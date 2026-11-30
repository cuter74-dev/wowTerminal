//! Flatpak 샌드박스 안에서 실행될 때의 처리 (#198).
//!
//! Flathub 판은 샌드박스 안에서 돈다. 샌드박스에는 사용자의 셸·tmux·claude·ssh-keygen이 없고
//! (GNOME 런타임의 /bin/sh 정도만 있다), 샌드박스의 /tmp는 호스트에서 보이지 않는다. 그래서
//! 샌드박스 안일 때(`FLATPAK_ID`가 있을 때)만:
//! - 로컬 탭의 셸과 tmux·ssh-keygen 같은 보조 프로그램을 `flatpak-spawn --host`로 호스트에서 띄운다.
//! - 호스트 프로세스가 읽을 파일(셸 통합 스크립트, ssh-keygen 결과)은 호스트에서도 같은 경로로
//!   보이는 폴더([`shared_tmp_dir`])에 둔다.
//!
//! 샌드박스 밖(일반 배포판 패키지·AppImage·맥·윈도)에서는 아무것도 바꾸지 않는다.
//! 매니페스트에는 `--talk-name=org.freedesktop.Flatpak`이 있어야 한다.

use std::path::PathBuf;
use std::sync::OnceLock;

/// Flatpak 샌드박스 안에서 실행 중인가. flatpak은 앱 id를 `FLATPAK_ID`로 넘긴다.
pub fn is_flatpak() -> bool {
    static F: OnceLock<bool> = OnceLock::new();
    *F.get_or_init(|| flatpak_id_set(std::env::var("FLATPAK_ID").ok().as_deref()))
}

fn flatpak_id_set(v: Option<&str>) -> bool {
    v.is_some_and(|s| !s.trim().is_empty())
}

/// 호스트와 샌드박스가 **같은 경로로** 보는 임시 폴더.
/// flatpak은 `XDG_CACHE_HOME`을 `~/.var/app/<id>/cache`로 주는데, 이 경로는 호스트에서도 그대로다.
/// 샌드박스 밖에서는 평소처럼 [`std::env::temp_dir`].
pub fn shared_tmp_dir() -> PathBuf {
    shared_tmp_dir_from(
        is_flatpak(),
        std::env::var_os("XDG_CACHE_HOME").map(PathBuf::from),
    )
}

fn shared_tmp_dir_from(flatpak: bool, cache: Option<PathBuf>) -> PathBuf {
    match cache.filter(|c| flatpak && !c.as_os_str().is_empty()) {
        Some(c) => c.join("tmp"),
        None => std::env::temp_dir(),
    }
}

/// `flatpak-spawn`에 넘길 인자. 호스트 프로세스는 샌드박스 환경을 물려받지 않으므로(호스트
/// 세션의 환경으로 뜬다) 넘길 변수는 `--env`로 하나씩 준다. `--watch-bus`: 앱이 죽으면 호스트
/// 프로세스도 같이 끝낸다.
pub fn host_argv(
    prog: &str,
    args: &[String],
    envs: &[(String, String)],
    cwd: Option<&str>,
) -> Vec<String> {
    let mut v = vec!["--host".to_string(), "--watch-bus".to_string()];
    for (k, val) in envs {
        v.push(format!("--env={k}={val}"));
    }
    if let Some(d) = cwd {
        v.push(format!("--directory={d}"));
    }
    v.push(prog.to_string());
    v.extend(args.iter().cloned());
    v
}

/// 프로그램을 실행할 `std::process::Command`. 샌드박스 안이면 `flatpak-spawn --host <prog>`,
/// 밖이면 그냥 `<prog>`. 뒤에 붙이는 `.arg()`는 그대로 호스트 프로그램의 인자가 된다.
pub fn command(prog: &str) -> std::process::Command {
    if is_flatpak() {
        let mut c = std::process::Command::new("flatpak-spawn");
        c.args(["--host", prog]);
        c
    } else {
        std::process::Command::new(prog)
    }
}

/// [`command`]의 tokio 판.
pub fn tokio_command(prog: &str) -> tokio::process::Command {
    if is_flatpak() {
        let mut c = tokio::process::Command::new("flatpak-spawn");
        c.args(["--host", prog]);
        c
    } else {
        tokio::process::Command::new(prog)
    }
}

/// 호스트 사용자의 로그인 셸(`getent passwd <user>`의 마지막 칸). 못 구하면 `$SHELL`, 그것도
/// 없으면 `/bin/bash`. 샌드박스 안에서만 쓴다 — 처음 한 번만 호스트에 묻는다.
pub fn host_login_shell() -> String {
    static S: OnceLock<String> = OnceLock::new();
    S.get_or_init(|| {
        let user = std::env::var("USER").unwrap_or_default();
        let from_passwd = (!user.is_empty())
            .then(|| command("getent").args(["passwd", &user]).output().ok())
            .flatten()
            .filter(|o| o.status.success())
            .and_then(|o| parse_passwd_shell(&String::from_utf8_lossy(&o.stdout)));
        from_passwd
            .or_else(|| std::env::var("SHELL").ok().filter(|s| !s.is_empty()))
            .unwrap_or_else(|| "/bin/bash".into())
    })
    .clone()
}

/// 프론트용: Flatpak 판이면 앱 자체 업데이트를 하지 않는다 — 업데이트는 Flathub(소프트웨어 센터)가 한다.
/// (Flatpak 안의 실행 파일은 읽기 전용이라 자체 업데이터가 바꿔 끼울 수도 없다.)
#[tauri::command]
pub fn app_is_flatpak() -> bool {
    is_flatpak()
}

/// `name:x:uid:gid:gecos:home:shell` 한 줄에서 셸.
fn parse_passwd_shell(text: &str) -> Option<String> {
    let line = text.lines().next()?;
    let shell = line.split(':').nth(6)?.trim();
    shell.starts_with('/').then(|| shell.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn flatpak_id_detection() {
        assert!(flatpak_id_set(Some("com.oopnwow.wowterminal")));
        assert!(!flatpak_id_set(Some("")));
        assert!(!flatpak_id_set(Some("  ")));
        assert!(!flatpak_id_set(None));
    }

    #[test]
    fn shared_tmp_dir_uses_cache_only_inside_flatpak() {
        let cache = PathBuf::from("/home/u/.var/app/com.oopnwow.wowterminal/cache");
        assert_eq!(
            shared_tmp_dir_from(true, Some(cache.clone())),
            cache.join("tmp")
        );
        // 샌드박스 밖에서는 XDG_CACHE_HOME이 있어도 평소 임시 폴더.
        assert_eq!(
            shared_tmp_dir_from(false, Some(cache)),
            std::env::temp_dir()
        );
        assert_eq!(shared_tmp_dir_from(true, None), std::env::temp_dir());
        assert_eq!(
            shared_tmp_dir_from(true, Some(PathBuf::new())),
            std::env::temp_dir()
        );
    }

    #[test]
    fn host_argv_order() {
        let v = host_argv(
            "/bin/zsh",
            &["-l".into(), "+o".into(), "promptsp".into()],
            &[
                ("TERM".into(), "xterm-256color".into()),
                ("ZDOTDIR".into(), "/home/u/.var/app/x/cache/tmp/z".into()),
            ],
            Some("/home/u/proj"),
        );
        assert_eq!(
            v,
            [
                "--host",
                "--watch-bus",
                "--env=TERM=xterm-256color",
                "--env=ZDOTDIR=/home/u/.var/app/x/cache/tmp/z",
                "--directory=/home/u/proj",
                "/bin/zsh",
                "-l",
                "+o",
                "promptsp",
            ]
        );
        assert_eq!(
            host_argv("bash", &[], &[], None),
            ["--host", "--watch-bus", "bash"]
        );
    }

    #[test]
    fn passwd_shell() {
        assert_eq!(
            parse_passwd_shell("cw:x:1000:1000:CW,,,:/home/cw:/usr/bin/zsh\n").as_deref(),
            Some("/usr/bin/zsh")
        );
        assert_eq!(parse_passwd_shell("cw:x:1000:1000::/home/cw:\n"), None);
        assert_eq!(parse_passwd_shell(""), None);
        assert_eq!(parse_passwd_shell("broken"), None);
    }

    #[test]
    fn command_is_plain_outside_flatpak() {
        // 테스트는 샌드박스 밖에서 돈다 — 프로그램을 그대로 실행해야 한다.
        if is_flatpak() {
            return;
        }
        let c = command("tmux");
        assert_eq!(c.get_program(), "tmux");
        assert_eq!(c.get_args().count(), 0);
    }
}
