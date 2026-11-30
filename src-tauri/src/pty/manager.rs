//! PTY 세션 매니저.

use std::collections::{HashMap, VecDeque};
use std::io::Write;
use std::sync::{Arc, Mutex};

use portable_pty::{native_pty_system, Child, CommandBuilder, PtySize};
use serde::{Deserialize, Serialize};
use thiserror::Error;

pub type SessionId = String;

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct PtyDims {
    pub cols: u16,
    pub rows: u16,
}

impl Default for PtyDims {
    fn default() -> Self {
        Self { cols: 80, rows: 24 }
    }
}

impl From<PtyDims> for PtySize {
    fn from(d: PtyDims) -> Self {
        PtySize {
            cols: d.cols,
            rows: d.rows,
            pixel_width: 0,
            pixel_height: 0,
        }
    }
}

#[derive(Debug, Error)]
pub enum PtyError {
    #[error("session not found: {0}")]
    NotFound(SessionId),

    #[error("pty io: {0}")]
    Io(String),

    #[error("backend: {0}")]
    Backend(String),
}

/// forwarder가 sink 호출 1회에 합치는 출력 상한 (#157). 이벤트 하나가 너무 커져 웹뷰가 한 번에
/// 큰 덩어리를 파싱하며 멈추지 않을 정도로 둔다.
const COALESCE_MAX: usize = 64 * 1024;

/// forwarder 루프 (#157): 청크 하나를 기다렸다가, 그 시점에 **이미 쌓인** 청크를 COALESCE_MAX까지
/// 붙여 sink를 1회 호출한다. 채널이 닫히면(reader 종료) 남은 것을 다 보낸 뒤 closed를 부른다.
fn forward_output(
    rx: &std::sync::mpsc::Receiver<Vec<u8>>,
    sink: &DataSink,
    closed: &ClosedSink,
    id: SessionId,
) {
    while let Ok(mut chunk) = rx.recv() {
        while chunk.len() < COALESCE_MAX {
            match rx.try_recv() {
                Ok(more) => chunk.extend_from_slice(&more),
                Err(_) => break,
            }
        }
        (sink)(id.clone(), chunk);
    }
    // 셸 종료/스트림 끊김 — 마지막 출력까지 보낸 **뒤** 프론트에 알린다 (#96).
    (closed)(id);
}

/// 데이터 송신 콜백 — Tauri 환경에서는 event emit으로 연결되지만,
/// 테스트에서는 채널이나 버퍼에 모을 수 있도록 추상화.
pub type DataSink = Arc<dyn Fn(SessionId, Vec<u8>) + Send + Sync>;

/// 세션 스트림 종료 콜백 (#96). SSH/PTY 공용 — 연결이 죽거나 셸이 종료되면 호출되어
/// 프론트에 `session:closed`를 알린다(끊김 감지·재접속 UI용).
pub type ClosedSink = Arc<dyn Fn(SessionId) + Send + Sync>;

/// 세션별 출력 ring buffer. 탭 분리(세션 인계) 시 새 창이 이전 스크롤백을 복원하도록
/// 출력 바이트를 세션마다 상한까지 누적한다. 상한 초과 시 오래된 앞부분부터 버린다.
///
/// `VecDeque`라 앞부분 버리기가 O(버린 양)이다 (#157). 예전 `Vec::drain(..excess)`는 상한에
/// 닿은 뒤 1 KiB 청크마다 ~512 KiB를 memmove했다(10 MB 출력에 83 ms → 0.5 ms). 이 store는
/// pty·ssh 전 세션이 mutex 하나를 공유하므로 그 시간만큼 다른 세션의 출력도 막혔다.
pub struct HistoryStore {
    inner: Mutex<HashMap<SessionId, VecDeque<u8>>>,
    cap: usize,
}

impl HistoryStore {
    pub fn new(cap: usize) -> Self {
        Self {
            inner: Mutex::new(HashMap::new()),
            cap,
        }
    }

    pub fn append(&self, id: &str, data: &[u8]) {
        let mut g = self.inner.lock().expect("history mutex poisoned");
        let buf = g.entry(id.to_string()).or_default();
        // 한 번에 cap보다 큰 청크면 꼬리만 남는다 — 넣었다가 버리지 않게 미리 자른다.
        let data = &data[data.len().saturating_sub(self.cap)..];
        let excess = (buf.len() + data.len()).saturating_sub(self.cap);
        buf.drain(..excess);
        buf.extend(data);
    }

    pub fn get(&self, id: &str) -> Vec<u8> {
        self.inner
            .lock()
            .expect("history mutex poisoned")
            .get(id)
            .map(|b| b.iter().copied().collect())
            .unwrap_or_default()
    }

    pub fn remove(&self, id: &str) {
        self.inner
            .lock()
            .expect("history mutex poisoned")
            .remove(id);
    }
}

struct Session {
    writer: Box<dyn Write + Send>,
    master: Box<dyn portable_pty::MasterPty + Send>,
    child: Box<dyn Child + Send + Sync>,
}

pub struct PtyManager {
    sessions: Mutex<HashMap<SessionId, Session>>,
    /// 다른 윈도우로 인계된 세션 — 다음 kill 1회 무시(세션 유지).
    detach_guard: Mutex<std::collections::HashSet<SessionId>>,
    sink: DataSink,
    closed: ClosedSink,
    history: Arc<HistoryStore>,
}

impl PtyManager {
    pub fn new(sink: DataSink) -> Self {
        Self::with_history(sink, Arc::new(HistoryStore::new(512 * 1024)))
    }

    pub fn with_history(sink: DataSink, history: Arc<HistoryStore>) -> Self {
        Self::with_closed(sink, history, Arc::new(|_| {}))
    }

    /// closed 콜백까지 받는 생성자 (#96). 스트림 종료 시 세션 ID로 호출된다.
    pub fn with_closed(
        sink: DataSink,
        history: Arc<HistoryStore>,
        closed: ClosedSink,
    ) -> Self {
        Self {
            sessions: Mutex::new(HashMap::new()),
            detach_guard: Mutex::new(std::collections::HashSet::new()),
            sink,
            closed,
            history,
        }
    }

    /// 세션 인계 보호 — 직후 kill 1회 무시.
    pub fn mark_detached(&self, id: &str) {
        self.detach_guard
            .lock()
            .expect("detach_guard poisoned")
            .insert(id.to_string());
    }

    /// 새 PTY 세션을 시작한다. 셸 미지정 시 OS 기본 (Linux: $SHELL or /bin/bash, Windows: cmd.exe).
    pub fn spawn(
        &self,
        program: Option<&str>,
        dims: PtyDims,
        cwd: Option<&str>,
    ) -> Result<SessionId, PtyError> {
        let pty_system = native_pty_system();
        let pair = pty_system
            .openpty(dims.into())
            .map_err(|e| PtyError::Backend(e.to_string()))?;

        let prog = program.map(|s| s.to_string()).unwrap_or_else(default_shell);
        // 실행할 명령을 먼저 모은다(#198) — Flatpak 안이면 이걸 `flatpak-spawn --host`로 감싸야
        // 해서, CommandBuilder에 바로 넣지 않고 인자·환경·폴더를 따로 들고 있는다.
        let mut spec = SpawnSpec::default();
        // 터미널 에뮬레이터는 TERM을 직접 설정해야 한다. portable-pty는 부모 환경만 상속하고
        // TERM을 넣지 않는데(get_base_env), macOS에서 Finder/Dock로 앱을 띄우면 부모 GUI
        // 프로세스에 TERM이 없어 셸이 TERM 없이 시작된다. TERM이 없으면 zsh ZLE가 커서 왼쪽
        // 이동(terminfo cub1)을 못 한다고 보고 백스페이스를 `\b`가 아니라 공백 재그리기로
        // 처리한다 → "백스페이스가 스페이스처럼 동작" + 한글 미러의 `\x7f` 되감기도 공백이 돼
        // 자모가 쌓인다(#83/#88/#100/제보 다수의 근본 원인). 실측: TERM이 없으면 zsh가 백스페이스에
        // "  "만 출력, 어떤 유효 TERM이든 `\b`(지우기)를 출력. xterm.js는 xterm 계열을 에뮬레이트.
        spec.env("TERM", "xterm-256color");
        spec.env("COLORTERM", "truecolor");
        // (#189) Finder로 띄운 앱엔 LANG이 없다 — 그러면 셸 안의 tmux가 UTF-8을 못 써 글자를 `_`로
        // 바꾼다. macOS 터미널 앱처럼 비어 있을 때만 시스템 언어로 채운다.
        if std::env::var("LANG").map(|v| v.is_empty()).unwrap_or(true) {
            spec.env("LANG", crate::locale::local_lang());
        }
        // zsh는 개행 없이 끝난 줄에 부분 줄 표시(%/PROMPT_SP)를 붙인다. 로그인 메시지가 없는
        // PTY 첫 프롬프트에서 거슬리게 나오므로 promptsp 옵션을 꺼서 시작한다.
        let shell_name = std::path::Path::new(&prog)
            .file_name()
            .and_then(|s| s.to_str())
            .map(|s| s.to_string());
        if shell_name.as_deref() == Some("zsh") {
            // 로그인 셸로 띄운다(-l): macOS Terminal.app처럼 /etc/zprofile(path_helper)와
            // 사용자 ~/.zprofile을 읽어 Homebrew/pyenv 등 PATH가 제대로 잡히게 한다.
            // (비로그인이면 .zprofile이 안 읽혀 "command not found"가 쏟아진다.)
            spec.arg("-l");
            spec.arg("+o");
            spec.arg("promptsp");
            setup_zsh_integration(&mut spec);
        } else if shell_name.as_deref() == Some("bash") {
            // bash는 로그인(-l)이면 --rcfile을 무시하므로(OSC133 주입 불가) 비로그인으로 두고,
            // rcfile 안에서 로그인 프로필(/etc/profile·~/.bash_profile 등)을 직접 source해 PATH를 잡는다.
            setup_bash_integration(&mut spec);
        }

        // 세션 복원(#90)/기본 시작 폴더(#91): 지정 디렉터리에서 시작. `~`는 홈으로 확장,
        // 디렉터리가 사라졌으면 무시(홈에서 시작).
        if let Some(dir) = cwd {
            let expanded = if let Some(rest) = dir.strip_prefix('~') {
                let home = std::env::var("HOME")
                    .or_else(|_| std::env::var("USERPROFILE"))
                    .unwrap_or_default();
                format!("{home}{rest}")
            } else {
                dir.to_string()
            };
            if std::path::Path::new(&expanded).is_dir() {
                spec.cwd = Some(expanded);
            }
        }
        let cmd = spec.into_command(&prog, crate::flatpak::is_flatpak());

        let child = pair
            .slave
            .spawn_command(cmd)
            .map_err(|e| PtyError::Backend(e.to_string()))?;

        let writer = pair
            .master
            .take_writer()
            .map_err(|e| PtyError::Backend(e.to_string()))?;
        let mut reader = pair
            .master
            .try_clone_reader()
            .map_err(|e| PtyError::Backend(e.to_string()))?;

        let session_id: SessionId = uuid::Uuid::new_v4().to_string();
        let session = Session {
            writer,
            master: pair.master,
            child,
        };
        self.sessions
            .lock()
            .expect("sessions mutex poisoned")
            .insert(session_id.clone(), session);

        // 출력 경로를 reader / forwarder 두 스레드로 나눈다 (#157). macOS 커널은 PTY read 1회를
        // ~1 KiB로 자르므로(10 MB 출력 = read 1만~7만 회) read마다 sink(히스토리 + base64 + IPC
        // emit)를 부르면 이벤트가 그만큼 생기고, reader가 sink에 묶여 자식 프로그램도 기다린다.
        // forwarder는 **이미 쌓인** 청크만 합쳐 보내므로 지연이 늘지 않는다 — 혼자 온 청크(타이핑
        // 에코)는 즉시 나가고, 합치기는 sink가 밀릴 때만 일어난다. 채널이 bounded라 forwarder가
        // 밀리면 reader가 막히고 PTY 버퍼가 차서 자식이 기다린다(종전과 같은 역압).
        let (tx, rx) = std::sync::mpsc::sync_channel::<Vec<u8>>(256);
        std::thread::spawn(move || {
            let mut buf = [0u8; 8192];
            loop {
                match reader.read(&mut buf) {
                    Ok(0) => break,
                    Ok(n) => {
                        if tx.send(buf[..n].to_vec()).is_err() {
                            break;
                        }
                    }
                    Err(_) => break,
                }
            }
            // tx drop → forwarder가 남은 청크를 비운 뒤 종료한다.
        });
        let sink = Arc::clone(&self.sink);
        let closed = Arc::clone(&self.closed);
        let id_for_thread = session_id.clone();
        std::thread::spawn(move || forward_output(&rx, &sink, &closed, id_for_thread));

        Ok(session_id)
    }

    pub fn write(&self, id: &str, data: &[u8]) -> Result<(), PtyError> {
        let mut guard = self.sessions.lock().expect("sessions mutex poisoned");
        let session = guard
            .get_mut(id)
            .ok_or_else(|| PtyError::NotFound(id.into()))?;
        session
            .writer
            .write_all(data)
            .map_err(|e| PtyError::Io(e.to_string()))?;
        session
            .writer
            .flush()
            .map_err(|e| PtyError::Io(e.to_string()))?;
        Ok(())
    }

    /// 이 세션의 작업 폴더(#168) — 전면 프로세스(tmux면 tmux 창), 아니면 셸의 폴더.
    /// 판정은 pty::cwd. 세션이 없거나 알 수 없으면 None.
    pub fn cwd(&self, id: &str) -> Option<String> {
        let (fg, shell, tty) = {
            let sessions = self.sessions.lock().expect("sessions mutex poisoned");
            let s = sessions.get(id)?;
            #[cfg(unix)]
            let (fg, tty) = (
                s.master.process_group_leader(),
                s.master
                    .tty_name()
                    .map(|p| p.to_string_lossy().into_owned()),
            );
            #[cfg(not(unix))]
            let (fg, tty): (Option<i32>, Option<String>) = (None, None);
            (fg, s.child.process_id().map(|p| p as i32), tty)
        };
        // tmux 질의는 하위 프로세스를 띄우므로 잠금 밖에서 한다.
        super::cwd::session_cwd(fg, shell, tty.as_deref())
    }

    pub fn resize(&self, id: &str, dims: PtyDims) -> Result<(), PtyError> {
        let guard = self.sessions.lock().expect("sessions mutex poisoned");
        let session = guard.get(id).ok_or_else(|| PtyError::NotFound(id.into()))?;
        session
            .master
            .resize(dims.into())
            .map_err(|e| PtyError::Backend(e.to_string()))
    }

    pub fn kill(&self, id: &str) -> Result<(), PtyError> {
        // 인계 보호된 세션이면 이번 kill 1회 무시.
        if self
            .detach_guard
            .lock()
            .expect("detach_guard poisoned")
            .remove(id)
        {
            return Ok(());
        }
        let mut guard = self.sessions.lock().expect("sessions mutex poisoned");
        let mut session = guard
            .remove(id)
            .ok_or_else(|| PtyError::NotFound(id.into()))?;
        let _ = session.child.kill();
        let _ = session.child.wait();
        self.history.remove(id);
        Ok(())
    }

    pub fn session_count(&self) -> usize {
        self.sessions
            .lock()
            .expect("sessions mutex poisoned")
            .len()
    }

    /// 살아있는 세션 id 목록 (#153). 데몬이 UI 재시작 후 "어떤 세션이 아직 살아있는지"를
    /// 알려주는 데 쓴다 — UI는 이 목록과 복원 스냅샷을 대조해 재attach 대상을 고른다.
    pub fn list_sessions(&self) -> Vec<SessionId> {
        self.sessions
            .lock()
            .expect("sessions mutex poisoned")
            .keys()
            .cloned()
            .collect()
    }
}

#[cfg(target_family = "unix")]
fn default_shell() -> String {
    // Flatpak 안의 $SHELL은 샌드박스에 없는 경로일 수 있다 — 호스트 계정의 로그인 셸을 쓴다(#198).
    if crate::flatpak::is_flatpak() {
        return crate::flatpak::host_login_shell();
    }
    std::env::var("SHELL").unwrap_or_else(|_| "/bin/bash".into())
}

/// PTY에서 띄울 명령(#198). 인자·추가 환경·시작 폴더를 모아 두었다가 [`SpawnSpec::into_command`]로
/// 만든다 — Flatpak 안이면 `flatpak-spawn --host`로 감싸 호스트에서 실행한다.
#[derive(Default, Debug)]
struct SpawnSpec {
    args: Vec<String>,
    envs: Vec<(String, String)>,
    cwd: Option<String>,
}

impl SpawnSpec {
    fn arg(&mut self, a: &str) {
        self.args.push(a.to_string());
    }

    fn env(&mut self, k: &str, v: &str) {
        self.envs.push((k.to_string(), v.to_string()));
    }

    fn into_command(self, prog: &str, flatpak: bool) -> CommandBuilder {
        if flatpak {
            let mut cmd = CommandBuilder::new("flatpak-spawn");
            for a in crate::flatpak::host_argv(prog, &self.args, &self.envs, self.cwd.as_deref()) {
                cmd.arg(a);
            }
            // 감싸는 flatpak-spawn 자체에도 TERM 등을 준다(호스트 쪽 값은 --env로 간다).
            for (k, v) in &self.envs {
                cmd.env(k, v);
            }
            return cmd;
        }
        let mut cmd = CommandBuilder::new(prog);
        for a in &self.args {
            cmd.arg(a);
        }
        for (k, v) in &self.envs {
            cmd.env(k, v);
        }
        if let Some(d) = &self.cwd {
            cmd.cwd(d);
        }
        cmd
    }
}

/// 로컬 zsh에 OSC 133(셸 시맨틱) 통합을 주입한다 — 에코 없이 ZDOTDIR 오버라이드로.
/// 사용자의 zsh 설정을 다시 source한 뒤 precmd/preexec 훅으로 명령 시작(C)·종료코드(D)를 emit.
/// 프론트는 이를 받아 명령별 종료코드·실행시간 배지를 표시한다.
fn setup_zsh_integration(cmd: &mut SpawnSpec) {
    // Flatpak 안이면 셸이 호스트에서 돈다 — 호스트에서도 보이는 폴더에 둔다(#198).
    let dir = crate::flatpak::shared_tmp_dir().join("wowterminal-zdotdir");
    if std::fs::create_dir_all(&dir).is_err() {
        return;
    }
    // 원래 ZDOTDIR(없으면 $HOME)을 기억해 사용자 설정을 다시 source한다.
    let orig = std::env::var("ZDOTDIR")
        .ok()
        .filter(|s| !s.is_empty())
        .or_else(|| std::env::var("HOME").ok())
        .unwrap_or_default();

    // .zshenv/.zprofile/.zlogin: 사용자 것 통과(ZDOTDIR 오버라이드로 안 읽히므로 직접 source).
    for name in [".zshenv", ".zprofile", ".zlogin"] {
        let body = format!(
            "[ -f \"$WT_ORIG_ZDOTDIR/{name}\" ] && source \"$WT_ORIG_ZDOTDIR/{name}\"\n"
        );
        let _ = std::fs::write(dir.join(name), body);
    }
    // .zshrc: 사용자 것 source + OSC 133 훅 + ZDOTDIR 원복.
    let zshrc = concat!(
        "[ -f \"$WT_ORIG_ZDOTDIR/.zshrc\" ] && source \"$WT_ORIG_ZDOTDIR/.zshrc\"\n",
        "autoload -Uz add-zsh-hook 2>/dev/null\n",
        // OSC 133 D(종료코드) + OSC 7(현재 작업 디렉터리). cwd는 파일 드래그 업로드 위치 등에 사용.
        "__wt_precmd() { print -n \"\\e]133;D;$?\\a\"; print -n \"\\e]7;file://${HOST}${PWD}\\a\"; }\n",
        "__wt_preexec() { print -n \"\\e]133;C\\a\"; }\n",
        "add-zsh-hook precmd __wt_precmd 2>/dev/null\n",
        "add-zsh-hook preexec __wt_preexec 2>/dev/null\n",
        "[ -n \"$WT_ORIG_ZDOTDIR\" ] && export ZDOTDIR=\"$WT_ORIG_ZDOTDIR\"\n",
    );
    let _ = std::fs::write(dir.join(".zshrc"), zshrc);

    cmd.env("WT_ORIG_ZDOTDIR", &orig);
    cmd.env("ZDOTDIR", &dir.to_string_lossy());
}

/// 로컬 bash에 주입하는 rcfile — 사용자 ~/.bashrc를 source한 뒤 OSC 133 훅 추가.
/// (DEBUG trap=명령 시작 C, PROMPT_COMMAND=종료 D;exit. 실행한 명령당 C 1회 보장.)
const BASH_RC: &str = concat!(
    // 로그인 셸이 아니어도 macOS Terminal.app과 동일한 PATH가 잡히도록 로그인 프로필을
    // 먼저 source한다(/etc/profile=path_helper, 사용자 ~/.bash_profile/.profile).
    "[ -f /etc/profile ] && source /etc/profile\n",
    "if [ -f ~/.bash_profile ]; then source ~/.bash_profile\n",
    "elif [ -f ~/.bash_login ]; then source ~/.bash_login\n",
    "elif [ -f ~/.profile ]; then source ~/.profile\n",
    "fi\n",
    "[ -f ~/.bashrc ] && source ~/.bashrc\n",
    // 가드 __wt_pe=1이면 C를 보내지 않는다. 1로 시작해 첫 프롬프트 전 C를 막고, 리셋은
    // PROMPT_COMMAND **맨 끝**(__wt_arm)에서 한다(#156). 예전엔 __wt_precmd 안에서 리셋해,
    // 사용자 PROMPT_COMMAND가 있으면 그 훅의 DEBUG trap이 프롬프트 시점에 C를 보냈다
    // → 실행시간에 프롬프트 대기시간이 섞이고 장시간 명령 알림이 오발됐다.
    "__wt_pe=1\n",
    "__wt_preexec() {\n",
    "  [ -n \"$COMP_LINE\" ] && return\n",
    "  [ \"$BASH_COMMAND\" = \"$PROMPT_COMMAND\" ] && return\n",
    "  [ \"$__wt_pe\" = \"1\" ] && return\n",
    "  __wt_pe=1\n",
    "  printf '\\033]133;C\\007'\n",
    "}\n",
    "__wt_precmd() { local e=$?; printf '\\033]133;D;%s\\007' \"$e\"; printf '\\033]7;file://%s%s\\007' \"$HOSTNAME\" \"$PWD\"; }\n",
    "__wt_arm() { __wt_pe=0; }\n",
    "trap '__wt_preexec' DEBUG\n",
    "PROMPT_COMMAND=\"__wt_precmd${PROMPT_COMMAND:+; $PROMPT_COMMAND}; __wt_arm\"\n",
);

/// 로컬 bash에 OSC 133 통합을 주입한다 — [`BASH_RC`]를 `--rcfile`로 넘긴다.
fn setup_bash_integration(cmd: &mut SpawnSpec) {
    let dir = crate::flatpak::shared_tmp_dir().join("wowterminal-bash");
    if std::fs::create_dir_all(&dir).is_err() {
        return;
    }
    let rc = dir.join("wt-bashrc.bash");
    if std::fs::write(&rc, BASH_RC).is_err() {
        return;
    }
    cmd.arg("--rcfile");
    cmd.arg(&rc.to_string_lossy());
}

#[cfg(target_family = "windows")]
fn default_shell() -> String {
    std::env::var("COMSPEC").unwrap_or_else(|_| "cmd.exe".into())
}

#[cfg(test)]
#[cfg(target_family = "unix")]
mod tests {
    use super::*;
    use std::sync::mpsc;
    use std::time::Duration;

    /// (#198) Flatpak이 아니면 명령을 그대로, Flatpak이면 flatpak-spawn --host로 감싸고
    /// 환경·시작 폴더를 --env/--directory로 넘긴다.
    #[test]
    fn spawn_spec_plain_and_flatpak() {
        let mk = || {
            let mut s = SpawnSpec::default();
            s.arg("-l");
            s.env("TERM", "xterm-256color");
            s.cwd = Some("/home/u/proj".into());
            s
        };
        let plain = mk().into_command("/bin/zsh", false);
        let argv: Vec<String> = plain
            .get_argv()
            .iter()
            .map(|a| a.to_string_lossy().into_owned())
            .collect();
        assert_eq!(argv, ["/bin/zsh", "-l"]);
        assert_eq!(
            plain
                .get_env("TERM")
                .map(|v| v.to_string_lossy().into_owned()),
            Some("xterm-256color".into())
        );
        assert_eq!(
            plain.get_cwd().map(|v| v.to_string_lossy().into_owned()),
            Some("/home/u/proj".into())
        );

        let fp = mk().into_command("/bin/zsh", true);
        let argv: Vec<String> = fp
            .get_argv()
            .iter()
            .map(|a| a.to_string_lossy().into_owned())
            .collect();
        assert_eq!(
            argv,
            [
                "flatpak-spawn",
                "--host",
                "--watch-bus",
                "--env=TERM=xterm-256color",
                "--directory=/home/u/proj",
                "/bin/zsh",
                "-l",
            ]
        );
        // 폴더는 호스트 쪽 --directory로만 — 샌드박스의 flatpak-spawn은 그 폴더가 안 보일 수 있다.
        assert!(fp.get_cwd().is_none());
    }

    fn collect_sink() -> (DataSink, mpsc::Receiver<(SessionId, Vec<u8>)>) {
        let (tx, rx) = mpsc::channel();
        let tx = Mutex::new(tx);
        let sink: DataSink = Arc::new(move |id, data| {
            let _ = tx
                .lock()
                .expect("collect_sink tx poisoned")
                .send((id, data));
        });
        (sink, rx)
    }

    fn read_until_marker(
        rx: &mpsc::Receiver<(SessionId, Vec<u8>)>,
        marker: &str,
        timeout: Duration,
    ) -> String {
        let start = std::time::Instant::now();
        let mut acc = String::new();
        while start.elapsed() < timeout {
            match rx.recv_timeout(Duration::from_millis(300)) {
                Ok((_, bytes)) => {
                    acc.push_str(&String::from_utf8_lossy(&bytes));
                    if acc.contains(marker) {
                        return acc;
                    }
                }
                Err(mpsc::RecvTimeoutError::Timeout) => continue,
                Err(mpsc::RecvTimeoutError::Disconnected) => break,
            }
        }
        acc
    }

    #[test]
    fn spawn_write_read_echo() {
        // /bin/sh로 단순한 echo를 시킨다. PTY 라인 에코 + 셸 출력 둘 다 잡아도 OK.
        let (sink, rx) = collect_sink();
        let mgr = PtyManager::new(sink);
        let id = mgr
            .spawn(Some("/bin/sh"), PtyDims { cols: 80, rows: 24 }, None)
            .expect("spawn");
        assert_eq!(mgr.session_count(), 1);

        mgr.write(&id, b"echo wowterm-hello\nexit\n").expect("write");
        let out = read_until_marker(&rx, "wowterm-hello", Duration::from_secs(5));
        assert!(out.contains("wowterm-hello"), "no marker, got: {out}");

        // 자식 프로세스가 exit하면 reader 스레드는 자연 종료. kill은 멱등.
        let _ = mgr.kill(&id);
    }

    #[test]
    fn resize_unknown_session_returns_not_found() {
        let (sink, _rx) = collect_sink();
        let mgr = PtyManager::new(sink);
        let err = mgr
            .resize("nope", PtyDims { cols: 100, rows: 30 })
            .unwrap_err();
        assert!(matches!(err, PtyError::NotFound(_)));
    }

    #[test]
    fn write_unknown_session_returns_not_found() {
        let (sink, _rx) = collect_sink();
        let mgr = PtyManager::new(sink);
        let err = mgr.write("nope", b"x").unwrap_err();
        assert!(matches!(err, PtyError::NotFound(_)));
    }

    #[test]
    fn kill_removes_session() {
        let (sink, _rx) = collect_sink();
        let mgr = PtyManager::new(sink);
        let id = mgr
            .spawn(Some("/bin/sh"), PtyDims::default(), None)
            .expect("spawn");
        assert_eq!(mgr.session_count(), 1);
        mgr.kill(&id).expect("kill");
        assert_eq!(mgr.session_count(), 0);
    }

    /// bash OSC 133 (#156): 사용자 PROMPT_COMMAND가 있어도 C(명령 시작)는 **실행한 명령마다
    /// 정확히 1회**이고, 첫 프롬프트 전이나 프롬프트 표시 시점에는 나가지 않아야 한다.
    /// (회귀 시 C가 D 직후 프롬프트 시점에 나가 실행시간에 대기시간이 섞였다.)
    #[test]
    fn bash_rc_emits_one_start_marker_per_command() {
        let Ok(bash) = which_bash() else { return }; // bash 없는 환경은 건너뜀
        let home = tempfile::tempdir().expect("tempdir");
        std::fs::write(home.path().join(".bashrc"), "PROMPT_COMMAND='true user_hook'\nPS1='$ '\n")
            .expect("bashrc");
        let rc = home.path().join("wt-bashrc.bash");
        std::fs::write(&rc, BASH_RC).expect("rc");
        // 프롬프트(stderr)와 마커(stdout)의 상대 순서를 보려고 2>&1로 한 스트림에 합친다.
        let mut child = std::process::Command::new("/bin/sh")
            .args(["-c", "exec \"$0\" --noprofile --rcfile \"$1\" -i 2>&1", bash])
            .arg(&rc)
            .env_clear()
            .env("HOME", home.path())
            .env("PATH", "/usr/bin:/bin")
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .spawn()
            .expect("spawn bash");
        child
            .stdin
            .take()
            .unwrap()
            .write_all(b"true\nfalse\nexit\n")
            .unwrap();
        let out = child.wait_with_output().expect("bash output");
        let text = String::from_utf8_lossy(&out.stdout);
        // 토큰열: 프롬프트 "$ " → "P", OSC 133 마커 → "C" / "D;<exit>".
        let mut toks: Vec<String> = Vec::new();
        let mut rest: &str = &text;
        loop {
            let (m, p) = (rest.find("\x1b]133;"), rest.find("$ "));
            match (m, p) {
                (Some(m), p) if p.map_or(true, |p| m < p) => {
                    let body = &rest[m + 6..];
                    let end = body.find('\x07').unwrap_or(body.len());
                    toks.push(body[..end].to_string());
                    rest = &body[end..];
                }
                (_, Some(p)) => {
                    toks.push("P".into());
                    rest = &rest[p + 2..];
                }
                _ => break,
            }
        }
        // 첫 프롬프트 → true → false → exit. C는 항상 프롬프트(P) **뒤**, 명령마다 1회.
        assert_eq!(
            toks,
            ["D;0", "P", "C", "D;0", "P", "C", "D;1", "P", "C"],
            "raw: {text:?}"
        );
    }

    /// HistoryStore 링버퍼 (#157): 상한을 넘으면 오래된 앞부분부터 버리고 마지막 cap 바이트만,
    /// 순서 그대로 남는다. cap보다 큰 단일 청크도 꼬리만 남는다.
    #[test]
    fn history_keeps_last_cap_bytes_in_order() {
        let h = HistoryStore::new(10);
        h.append("s", b"abcdef");
        assert_eq!(h.get("s"), b"abcdef");
        h.append("s", b"ghijkl");
        assert_eq!(h.get("s"), b"cdefghijkl");
        h.append("s", b"0123456789XYZ");
        assert_eq!(h.get("s"), b"3456789XYZ");
        assert!(h.get("other").is_empty());
        h.remove("s");
        assert!(h.get("s").is_empty());
    }

    /// forwarder 합치기 규칙 (#157, 결정적): 이미 쌓인 청크는 COALESCE_MAX까지 한 번에, 순서대로.
    /// 혼자 온 청크는 합칠 것이 없으니 그대로 즉시 나간다(지연 없음).
    #[test]
    fn forward_output_merges_queued_chunks_up_to_cap() {
        let calls: Arc<Mutex<Vec<Vec<u8>>>> = Arc::default();
        let c = Arc::clone(&calls);
        let sink: DataSink = Arc::new(move |_, d| c.lock().unwrap().push(d));
        let closed_n = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let cn = Arc::clone(&closed_n);
        let closed: ClosedSink = Arc::new(move |_| {
            cn.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        });

        // 1 KiB 청크 100개가 이미 쌓여 있음 → 64 KiB + 36 KiB 두 번.
        let (tx, rx) = mpsc::sync_channel::<Vec<u8>>(1000);
        let mut expected = Vec::new();
        for i in 0..100u8 {
            let chunk = vec![i; 1024];
            expected.extend_from_slice(&chunk);
            tx.send(chunk).unwrap();
        }
        drop(tx);
        forward_output(&rx, &sink, &closed, "s".into());
        let got = calls.lock().unwrap();
        assert_eq!(
            got.iter().map(Vec::len).collect::<Vec<_>>(),
            [COALESCE_MAX, 100 * 1024 - COALESCE_MAX]
        );
        assert_eq!(got.concat(), expected);
        assert_eq!(closed_n.load(std::sync::atomic::Ordering::SeqCst), 1);
        drop(got);

        // 혼자 온 청크는 그대로 1회.
        calls.lock().unwrap().clear();
        let (tx, rx) = mpsc::sync_channel::<Vec<u8>>(4);
        tx.send(b"a".to_vec()).unwrap();
        drop(tx);
        forward_output(&rx, &sink, &closed, "s".into());
        assert_eq!(*calls.lock().unwrap(), vec![b"a".to_vec()]);
    }

    /// reader/forwarder 분리 (#157): sink가 느리면 쌓인 청크를 합쳐 호출 수가 크게 줄고,
    /// 내용은 바이트 단위로 같고 순서도 유지되며, closed는 마지막 데이터 **뒤**에 온다.
    #[test]
    fn forwarder_coalesces_output_when_sink_is_slow() {
        #[derive(Debug, PartialEq)]
        enum Ev {
            Data(usize),
            Closed,
        }
        let events: Arc<Mutex<Vec<Ev>>> = Arc::default();
        let bytes: Arc<Mutex<Vec<u8>>> = Arc::default();
        let (ev, by) = (Arc::clone(&events), Arc::clone(&bytes));
        let sink: DataSink = Arc::new(move |_, data| {
            // 웹뷰 IPC emit 같은 느린 sink를 흉내 낸다.
            std::thread::sleep(Duration::from_millis(2));
            ev.lock().unwrap().push(Ev::Data(data.len()));
            by.lock().unwrap().extend_from_slice(&data);
        });
        let ev = Arc::clone(&events);
        let (done_tx, done_rx) = mpsc::channel();
        let closed: ClosedSink = Arc::new(move |_| {
            ev.lock().unwrap().push(Ev::Closed);
            let _ = done_tx.send(());
        });
        let mgr = PtyManager::with_closed(sink, Arc::new(HistoryStore::new(1024)), closed);
        // 20000줄(약 170 KB)을 한 줄씩 출력. 줄 번호로 순서를 검증한다.
        let id = mgr
            .spawn(
                Some("/bin/sh"),
                PtyDims { cols: 80, rows: 24 },
                None,
            )
            .expect("spawn");
        mgr.write(&id, b"stty -echo; i=0; while [ $i -lt 20000 ]; do echo L$i; i=$((i+1)); done; exit\n")
            .expect("write");
        done_rx
            .recv_timeout(Duration::from_secs(30))
            .expect("closed callback");

        let events = events.lock().unwrap();
        assert_eq!(events.last(), Some(&Ev::Closed), "closed must come last");
        let calls = events.iter().filter(|e| matches!(e, Ev::Data(_))).count();
        let text = String::from_utf8_lossy(&bytes.lock().unwrap()).replace("\r\n", "\n");
        let lines: Vec<&str> = text.lines().filter(|l| l.starts_with('L')).collect();
        let expected: Vec<String> = (0..20000).map(|i| format!("L{i}")).collect();
        assert_eq!(lines, expected, "output must be complete and in order");
        // 실제 PTY 경로 안전망(정밀 검증은 forward_output 단위 테스트). 실측: 합치기 48회 /
        // 끄면 405회(M5). 머신 속도에 따라 흔들리므로 임계값은 느슨하게 둔다.
        assert!(calls < 2000, "expected coalescing, got {calls} sink calls");
        assert!(
            events.iter().all(|e| match e {
                Ev::Data(n) => *n <= COALESCE_MAX + 8192,
                Ev::Closed => true,
            }),
            "a merged chunk exceeded the cap"
        );
    }

    fn which_bash() -> Result<&'static str, ()> {
        ["/bin/bash", "/usr/bin/bash"]
            .into_iter()
            .find(|p| std::path::Path::new(p).exists())
            .ok_or(())
    }

    /// 작업 폴더 판정(#168): 셸에서 프로그램을 실행 중이면 그 프로그램의 폴더.
    #[cfg(unix)]
    #[test]
    fn cwd_follows_foreground_program() {
        let (sink, _rx) = collect_sink();
        let mgr = PtyManager::new(sink);
        let home = tempfile::tempdir().unwrap();
        let proj = tempfile::tempdir().unwrap();
        let id = mgr
            .spawn(
                Some("/bin/sh"),
                PtyDims { cols: 80, rows: 24 },
                home.path().to_str(),
            )
            .unwrap();
        std::thread::sleep(Duration::from_millis(200));
        let canon = |p: &str| std::fs::canonicalize(p).unwrap();
        assert_eq!(
            canon(&mgr.cwd(&id).unwrap()),
            canon(home.path().to_str().unwrap())
        );
        // 다른 폴더에서 전면 프로그램(sleep) 실행 — 셸 폴더(home)가 아니라 그 프로그램의 폴더.
        let cmd = format!("cd '{}' && exec sleep 30\n", proj.path().display());
        mgr.write(&id, cmd.as_bytes()).unwrap();
        std::thread::sleep(Duration::from_millis(400));
        let got = mgr.cwd(&id).unwrap();
        mgr.kill(&id).unwrap();
        assert_eq!(canon(&got), canon(proj.path().to_str().unwrap()));
    }

    /// 작업 폴더 판정(#168): 전면이 tmux 클라이언트면 그 tmux 창의 폴더. 격리된 TMUX_TMPDIR로
    /// 사용자 tmux 서버와 섞이지 않게 한다(판정도 같은 환경 변수를 본다). tmux가 없으면 건너뛴다.
    #[cfg(unix)]
    #[test]
    fn cwd_asks_tmux_for_the_pane_folder() {
        if ![
            "/opt/homebrew/bin/tmux",
            "/usr/local/bin/tmux",
            "/usr/bin/tmux",
        ]
        .iter()
        .any(|p| std::path::Path::new(p).is_file())
        {
            eprintln!("tmux not installed — skipped");
            return;
        }
        // tmux 안에서 테스트를 돌리면 $TMUX가 사용자의 실제 서버를 가리킨다. tmux는 TMUX_TMPDIR보다
        // $TMUX의 소켓을 먼저 써서, 아래 kill-server가 **사용자의 tmux 서버를 꺼 버렸다**(2026-11-30,
        // 그 안의 세션이 모두 죽음). 이 테스트는 반드시 자기 임시 서버만 건드려야 한다 — $TMUX를 지우고
        // kill-server에는 소켓을 -S로 직접 준다.
        std::env::remove_var("TMUX");
        std::env::remove_var("TMUX_PANE");
        let sock = tempfile::tempdir().unwrap();
        std::env::set_var("TMUX_TMPDIR", sock.path());
        let (sink, _rx) = collect_sink();
        let mgr = PtyManager::new(sink);
        let home = tempfile::tempdir().unwrap();
        let proj = tempfile::tempdir().unwrap();
        let id = mgr
            .spawn(
                Some("/bin/sh"),
                PtyDims { cols: 80, rows: 24 },
                home.path().to_str(),
            )
            .unwrap();
        std::thread::sleep(Duration::from_millis(200));
        let tmux = [
            "/opt/homebrew/bin/tmux",
            "/usr/local/bin/tmux",
            "/usr/bin/tmux",
        ]
        .iter()
        .find(|p| std::path::Path::new(p).is_file())
        .unwrap();
        // 바깥 셸은 home에 둔 채 tmux 세션을 프로젝트 폴더에서 시작(= 프로젝트에서 tmux를 연 상황).
        let cmd = format!(
            "{tmux} -f /dev/null new-session -s wtcwd -c '{}'\n",
            proj.path().display()
        );
        mgr.write(&id, cmd.as_bytes()).unwrap();
        let mut got = None;
        for _ in 0..30 {
            std::thread::sleep(Duration::from_millis(100));
            got = mgr.cwd(&id);
            if got.as_deref().map(|g| std::fs::canonicalize(g).ok())
                == Some(std::fs::canonicalize(proj.path()).ok())
            {
                break;
            }
        }
        // 기본 소켓 이름은 default — TMUX_TMPDIR/tmux-<uid>/default. -S로 그 소켓만 지정한다.
        let uid = unsafe { libc::getuid() };
        let own = sock.path().join(format!("tmux-{uid}")).join("default");
        let _ = std::process::Command::new(tmux)
            .arg("-S")
            .arg(&own)
            .arg("kill-server")
            .env_remove("TMUX")
            .env("TMUX_TMPDIR", sock.path())
            .status();
        mgr.kill(&id).unwrap();
        std::env::remove_var("TMUX_TMPDIR");
        let canon = |p: &str| std::fs::canonicalize(p).unwrap();
        assert_eq!(
            canon(&got.expect("cwd")),
            canon(proj.path().to_str().unwrap())
        );
    }
}
