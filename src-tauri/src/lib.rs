pub mod ai;
pub mod daemon;
pub mod flatpak;
pub mod locale;
pub mod pty;
pub mod secrets;
pub mod ssh;
mod telemetry;
pub mod windows;

use std::sync::Arc;

use ai::registry::AiRegistry;
use pty::commands::PtyState;
use secrets::SecretStore;
#[cfg(any(desktop, target_os = "android"))]
use secrets::EncryptedFileStore;
#[cfg(target_os = "ios")]
use secrets::KeyringStore;
use tauri::Manager;
use windows::DetachedRegistry;

#[tauri::command]
fn greet(name: &str) -> String {
    format!("Hello, {}! Welcome to wowTerminal.", name)
}

/// 머신 고유 ID에서 secret 파일 암호화용 패스프레이즈를 파생한다(데스크탑 전용).
/// 입력 없이 무프롬프트로 동작하지만, OS 키링과 달리 같은 머신·같은 사용자면 복호화 가능
/// (개인 개발/사용 용도의 trade-off). 머신 ID 조회 실패 시 고정 폴백.
/// 모바일(iOS/Android)은 OS 키체인(KeyringStore)을 쓰므로 이 경로를 타지 않는다.
#[cfg(desktop)]
fn machine_passphrase() -> String {
    let id = machine_uid::get().unwrap_or_else(|_| "wowterminal-fallback-machine".to_string());
    format!("wowterminal-secret-v1:{id}")
}

/// GlitchTip(Sentry 호환) 에러 추적 DSN. 공개 수집 키라 임베드해도 안전(비밀 아님).
/// 환경변수 `WOWTERMINAL_GLITCHTIP_DSN`로 덮어쓰거나, 빈 값으로 두면 추적을 끈다(opt-out).
const GLITCHTIP_DSN: &str = "https://2ef14eda5436494bbc33413ed35ae9ed@glitchtip.oopnwow.com/1";

/// 데스크톱·iOS 설정 폴더. Android는 Tauri의 app_config_dir을 쓴다(#142, setup 참고).
#[cfg(not(target_os = "android"))]
fn default_config_dir() -> std::path::PathBuf {
    dirs::config_dir()
        .map(|p| p.join("wowterminal"))
        .unwrap_or_else(|| std::path::PathBuf::from("."))
}

/// Sentry/GlitchTip을 초기화하고 가드를 반환한다. 가드가 살아있는 동안만 이벤트가 전송되므로
/// 호출부(run)에서 앱 수명 동안 보관해야 한다. DSN이 비거나 오류 보고가 꺼져 있으면 None.
fn init_error_tracking() -> Option<sentry::ClientInitGuard> {
    // 설정에서 오류 보고를 꺼 두었으면 클라이언트를 만들지 않는다(#182). Android는 설정 폴더를
    // Tauri에서 받아야 해 여기서는 모른다 — 그때는 setup의 load_pref가 선택을 읽기 전까지
    // before_send가 모두 버리고, 읽은 뒤에는 그 선택을 따른다(telemetry::ENABLED).
    #[cfg(not(target_os = "android"))]
    let config_dir = Some(default_config_dir());
    #[cfg(target_os = "android")]
    let config_dir: Option<std::path::PathBuf> = None;
    let dsn = telemetry::backend_dsn(
        std::env::var("WOWTERMINAL_GLITCHTIP_DSN").ok(),
        GLITCHTIP_DSN,
        config_dir.as_deref(),
    )?;
    let guard = sentry::init((
        dsn,
        sentry::ClientOptions {
            release: sentry::release_name!(), // wowterminal@<버전>
            environment: Some(
                if cfg!(debug_assertions) { "development" } else { "production" }.into(),
            ),
            // 개인 정보는 보내지 않는다(#177): 컴퓨터 이름(server_name) 없음, panic 메시지의
            // 홈 경로·컴퓨터 이름은 가리고 사용자·extra·breadcrumb은 지운다(telemetry.rs).
            send_default_pii: false,
            server_name: Some("".into()),
            max_breadcrumbs: 0,
            before_send: Some(std::sync::Arc::new(telemetry::scrub_event)),
            ..Default::default()
        },
    ));
    // 백엔드/프론트를 한 프로젝트에서 태그로 구분한다.
    sentry::configure_scope(|scope| scope.set_tag("component", "backend"));
    Some(guard)
}

#[cfg(desktop)]
const QUIT_MENU_ID: &str = "wt-quit";

/// 기본 메뉴의 "종료"(⌘Q)를 앱이 가로챌 수 있는 항목으로 바꾼다(#166). 기본 항목은 macOS에서
/// NSApp terminate로 곧바로 끝나(tao가 applicationShouldTerminate를 다루지 않음) 저장 안 한
/// 편집 탭을 확인할 틈이 없다. 단축키는 macOS의 ⌘Q만 — Windows·Linux에 Ctrl+Q를 걸면 터미널의
/// Ctrl+Q(XON 등)를 빼앗는다.
#[cfg(desktop)]
fn replace_quit_item<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    menu: &tauri::menu::Menu<R>,
) -> tauri::Result<()> {
    use tauri::menu::{MenuItem, MenuItemKind};
    for top in menu.items()? {
        let MenuItemKind::Submenu(sub) = top else {
            continue;
        };
        for (i, item) in sub.items()?.into_iter().enumerate() {
            let MenuItemKind::Predefined(p) = &item else {
                continue;
            };
            let text = p.text()?.replace('&', "");
            if !text.to_lowercase().starts_with("quit") {
                continue;
            }
            #[cfg(target_os = "macos")]
            let accel = Some("Cmd+Q");
            #[cfg(not(target_os = "macos"))]
            let accel: Option<&str> = None;
            sub.remove_at(i)?;
            sub.insert(
                &MenuItem::with_id(app, QUIT_MENU_ID, &text, true, accel)?,
                i,
            )?;
        }
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // rustls(0.23) 프로세스 기본 CryptoProvider를 명시 설치한다. ring·aws-lc-rs가 트리에
    // 공존하면 reqwest/russh가 기본 provider를 자동 결정 못 해 패닉한다 — iOS 시작 시
    // sentry의 reqwest에서 SIGABRT로 실측(#114). 데스크탑은 우연히 안 걸렸으나 전 플랫폼 안전.
    let _ = rustls::crypto::ring::default_provider().install_default();

    // 가드는 run()이 반환할 때까지(=앱 종료까지) 살아있어야 panic/에러가 전송된다.
    let _sentry_guard = init_error_tracking();

    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_os::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .manage(AiRegistry::new())
        .manage(DetachedRegistry::default())
        .setup(|app| {
            // 기본 메뉴(App/Edit/Window 등)를 설정한다. Edit 메뉴의 Copy/Paste/Cut/Select All이
            // 있어야 macOS 등에서 cmd+C/V/X/A 키가 입력창·터미널로 전달된다(없으면 동작 안 함).
            // 네이티브 메뉴바는 데스크탑 전용 — iOS/Android에는 없다.
            #[cfg(desktop)]
            {
                let menu = tauri::menu::Menu::default(app.handle())?;
                replace_quit_item(app.handle(), &menu)?;
                app.set_menu(menu)?;
                // 자체 "종료" 항목(#166): 메인 창이 저장 안 한 파일을 확인한 뒤 스스로 종료한다.
                // 메인 창이 없으면(분리 창만 남음) 확인할 편집 탭도 없으니 바로 종료.
                app.on_menu_event(|app, event| {
                    if event.id() == QUIT_MENU_ID {
                        use tauri::Emitter;
                        if app.get_webview_window("main").is_some() {
                            let _ = app.emit_to("main", "wt://quit-requested", ());
                        } else {
                            app.exit(0);
                        }
                    }
                });
            }

            // 세션 출력 ring buffer (pty/ssh 공유) — 탭 분리 시 스크롤백 복원용.
            let history = Arc::new(pty::manager::HistoryStore::new(512 * 1024));
            app.manage(pty::commands::HistoryState(Arc::clone(&history)));

            // PtyState 등록은 config_dir 계산 뒤로 미룬다 — 세션 데몬(#153) 소켓 경로가
            // config_dir 아래이기 때문. 인프로세스 매니저는 데몬 폴백용으로 그대로 만든다.
            let pty_manager = pty::commands::build_manager(&app.handle(), Arc::clone(&history));

            // 설정 디렉토리. 데스크탑·iOS는 dirs::config_dir() 유지 — 기존 설치의 데이터
            // 경로를 바꾸지 않는다(iOS는 샌드박스 HOME 기반이라 dirs가 유효 경로를 반환).
            // Android는 dirs가 Linux처럼 $XDG/$HOME 기반이라 쓰기 불가 경로("/.config" 류)가
            // 나와 hosts.toml 저장이 "io error"로 실패했다(#142) — Tauri의 app_config_dir
            // (앱 내부 저장소, /data/user/0/<pkg>/…)를 쓴다. Android는 여태 저장이 안 됐으니
            // 경로 변경으로 잃을 기존 데이터가 없다.
            #[cfg(target_os = "android")]
            let config_dir = app
                .path()
                .app_config_dir()
                .expect("android app config dir");
            #[cfg(not(target_os = "android"))]
            let config_dir = default_config_dir();
            let _ = std::fs::create_dir_all(&config_dir);
            // 설정의 "오류 보고 보내기"(#178) — 끔 표시가 있으면 백엔드 오류 보고를 보내지 않는다.
            telemetry::load_pref(&config_dir);

            // 세션 데몬 (#153): PTY를 UI보다 오래 사는 별도 프로세스가 소유하게 해, 자동
            // 업데이트의 relaunch()로 앱이 재시작돼도 로컬 셸(Claude Code/Gemini 등)이 계속
            // 돌게 한다. 연결/스폰 실패 시 daemon=None → 기존 인프로세스 경로로 동작(무회귀).
            #[cfg(unix)]
            let daemon = pty::commands::connect_daemon(&app.handle(), &config_dir);
            app.manage(PtyState {
                manager: pty_manager,
                #[cfg(unix)]
                daemon,
            });

            // secret 저장 (ssh/ai가 같은 store 공유, 키는 각자 id로 네임스페이스).
            // 데스크탑: OS 키링 대신 머신 키 기반 암호화 파일(EncryptedFileStore) — unsigned
            // 빌드에서 macOS Keychain이 매 실행 권한을 묻는 문제를 피한다.
            // iOS: OS 키체인(KeyringStore).
            // Android: keyring 크레이트에 Android 백엔드가 없어 인메모리 mock으로 떨어진다 —
            // 저장이 성공하는 척만 하고 재시작 시 소실돼 API 키/SSH 비번이 전부 증발했다(#146).
            // 데스크탑과 같은 암호화 파일을 쓰되, machine-uid도 Android 미지원이라 첫 실행에
            // 생성한 설치별 랜덤 키 파일을 패스프레이즈로 쓴다. 키 파일이 같은 앱 내부
            // 저장소에 있으므로 보호 경계는 앱 샌드박스 자체다(root 없는 기기에서 타 앱
            // 접근 불가) — 데스크탑 머신키 방식과 동등한 트레이드오프.
            #[cfg(desktop)]
            let secret_store: Arc<dyn SecretStore> = Arc::new(
                EncryptedFileStore::open_or_create(
                    config_dir.join("secrets.enc"),
                    &machine_passphrase(),
                )
                .expect("open encrypted secret store"),
            );
            #[cfg(target_os = "ios")]
            let secret_store: Arc<dyn SecretStore> = Arc::new(KeyringStore::new("wowterminal"));
            // Android는 **지연 초기화**로 감싼다: Argon2id(64MiB) 키 유도가 모바일 CPU에서
            // 수 초 걸려 setup을 블록하면, 그 사이 웹뷰가 먼저 떠 invoke가
            // "state not managed" 에러로 실패한다(재시작 직후 AI 탭에서 실측). 첫 시크릿
            // 사용 시 1회만 초기화하고 setup은 즉시 통과한다.
            #[cfg(target_os = "android")]
            let secret_store: Arc<dyn SecretStore> = {
                struct LazyEncryptedStore {
                    dir: std::path::PathBuf,
                    inner: std::sync::OnceLock<Arc<dyn SecretStore>>,
                }
                impl LazyEncryptedStore {
                    fn get(&self) -> &Arc<dyn SecretStore> {
                        self.inner.get_or_init(|| {
                            let key_path = self.dir.join("secret.key");
                            let passphrase = match std::fs::read_to_string(&key_path) {
                                Ok(s) if !s.trim().is_empty() => s,
                                _ => {
                                    use rand::RngCore;
                                    let mut buf = [0u8; 32];
                                    rand::thread_rng().fill_bytes(&mut buf);
                                    let hex: String =
                                        buf.iter().map(|b| format!("{b:02x}")).collect();
                                    let _ = std::fs::write(&key_path, &hex);
                                    hex
                                }
                            };
                            Arc::new(
                                EncryptedFileStore::open_or_create(
                                    self.dir.join("secrets.enc"),
                                    passphrase.trim(),
                                )
                                .expect("open encrypted secret store"),
                            )
                        })
                    }
                }
                impl secrets::SecretStore for LazyEncryptedStore {
                    fn save(&self, id: &str, value: &[u8]) -> Result<(), secrets::SecretError> {
                        self.get().save(id, value)
                    }
                    fn load(&self, id: &str) -> Result<secrets::Secret, secrets::SecretError> {
                        self.get().load(id)
                    }
                    fn delete(&self, id: &str) -> Result<(), secrets::SecretError> {
                        self.get().delete(id)
                    }
                }
                Arc::new(LazyEncryptedStore {
                    dir: config_dir.clone(),
                    inner: std::sync::OnceLock::new(),
                })
            };

            // AI backends.toml 로드 후 registry에 등록.
            let mut ai_state = ai::commands::build_state(config_dir.join("backends.toml"));
            ai_state.secrets = secret_store.clone();
            let registry = app.state::<AiRegistry>().inner().clone();
            let state_for_bootstrap = ai::commands::AiState {
                backends: ai::store::BackendsStore::new(config_dir.join("backends.toml")),
                secrets: secret_store.clone(),
            };
            tauri::async_runtime::spawn(async move {
                ai::commands::bootstrap_registry(&state_for_bootstrap, &registry).await;
            });
            app.manage(ai_state);
            let hosts_path = config_dir.join("hosts.toml");
            let known_hosts_path = config_dir.join("known_hosts.toml");
            let groups_path = config_dir.join("groups.toml");
            let tags_path = config_dir.join("tags.toml");
            let keys_path = config_dir.join("keys.toml");
            let mut ssh_state = ssh::commands::build_state(
                &app.handle(),
                hosts_path,
                known_hosts_path,
                groups_path,
                tags_path,
                keys_path,
                Arc::clone(&history),
            );
            ssh_state.secrets = Some(secret_store.clone());
            // SSH 세션도 데몬이 소유한다(#160) — 단, 데몬이 SSH를 아는 v2 이상일 때만. 업데이트
            // 직후 살아 있는 구버전(v1) 데몬이면 SSH는 종전처럼 인프로세스로 둔다.
            #[cfg(unix)]
            {
                ssh_state.daemon = app
                    .state::<PtyState>()
                    .daemon
                    .clone()
                    .filter(|d| d.protocol() >= 2);
            }
            app.manage(ssh_state);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            telemetry::set_error_reporting,
            greet,
            ai::commands::ai_list_backends,
            ai::usage::ai_usage,
            ai::commands::ai_complete,
            ai::commands::ai_complete_stream,
            ai::commands::ai_list_backend_configs,
            ai::commands::ai_list_models,
            ai::commands::ai_save_backend,
            ai::commands::ai_delete_backend,
            pty::commands::pty_spawn,
            pty::commands::session_history,
            pty::commands::daemon_live_sessions,
            pty::commands::daemon_replaced_stale,
            pty::commands::pty_write,
            pty::commands::pty_resize,
            pty::commands::pty_kill,
            ssh::commands::ssh_list_hosts,
            ssh::commands::ssh_save_host,
            ssh::commands::ssh_delete_host,
            ssh::commands::ssh_connect,
            ssh::commands::ssh_write,
            ssh::commands::ssh_remote_cwd,
            ssh::commands::ssh_paste_upload,
            ssh::commands::ssh_tmux_sessions,
            ssh::commands::ssh_probe_system,
            pty::commands::local_tmux_sessions,
            flatpak::app_is_flatpak,
            pty::commands::pty_cwd,
            pty::commands::local_system_info,
            ssh::commands::ssh_resize,
            ssh::commands::ssh_kill,
            ssh::commands::ssh_list_known_hosts,
            ssh::commands::ssh_forget_known_host,
            ssh::commands::ssh_trust_known_host,
            ssh::commands::secrets_unlock,
            ssh::commands::ssh_remember_password,
            ssh::commands::ssh_list_groups,
            ssh::commands::ssh_save_group,
            ssh::commands::ssh_delete_group,
            ssh::commands::ssh_list_tags,
            ssh::commands::ssh_save_tag,
            ssh::commands::ssh_delete_tag,
            ssh::commands::ssh_list_keys,
            ssh::commands::ssh_generate_key,
            ssh::commands::ssh_import_key,
            ssh::commands::ssh_delete_key,
            ssh::commands::agent_host_scan,
            ssh::commands::agent_host_send,
            ssh::commands::agent_host_focus,
            ssh::commands::sftp_open,
            ssh::commands::sftp_list,
            ssh::commands::sftp_disconnect,
            ssh::commands::sftp_download,
            ssh::commands::sftp_upload,
            ssh::commands::sftp_remove,
            ssh::commands::sftp_rename,
            ssh::commands::sftp_mkdir,
            ssh::commands::sftp_touch,
            ssh::commands::sftp_read_for_edit,
            ssh::commands::sftp_write_text,
            ssh::commands::sftp_read_bytes,
            ssh::commands::sftp_chmod,
            ssh::commands::sftp_search,
            ssh::commands::local_list_dir,
            ssh::commands::local_read_text,
            ssh::commands::local_read_for_edit,
            ssh::files::file_open,
            ssh::files::file_save,
            ssh::files::file_stamp,
            ssh::files::file_create,
            ssh::files::file_mkdir,
            ssh::files::file_rename,
            ssh::files::file_count,
            ssh::files::file_delete,
            ssh::files::reveal_in_file_manager,
            ssh::commands::local_write_text,
            ssh::commands::local_copy_into,
            ssh::commands::tunnel_start_local,
            ssh::commands::tunnel_start_dynamic,
            ssh::commands::tunnel_start_remote,
            ssh::commands::tunnel_stop,
            ssh::commands::tunnel_list,
            ssh::commands::session_log_append,
            ssh::commands::ssh_read_config,
            ssh::commands::local_read_bytes,
            windows::open_detached_window,
            windows::mark_session_detached,
            windows::detached_init,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
