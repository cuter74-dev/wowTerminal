//! 서버 tmux 패널의 AI 에이전트 (#203). 탭이 붙어 있지 않은 tmux 세션까지 에이전트 목록에 올리고,
//! 그 패널에 답·지시를 보낸다. 앱이 따로 여는 연결(파일 브라우저와 같은 앱 안 연결)에서 고정된
//! 명령만 실행한다 — 대화형 화면에 흔적이 없고, 세션 데몬 버전과 상관없이 된다.
//!
//! - 읽기: 모든 패널의 id·세션·창 번호와 보이는 화면(`tmux capture-pane -p`). 에이전트 판정은
//!   탭과 같은 화면 규칙(프런트엔드 aiActivity.ts)으로 한다.
//! - 보내기: 정해 둔 키(숫자·화살표·Enter·Esc)는 `send-keys`, 글은 exec 채널 stdin으로 받아
//!   `load-buffer` → `paste-buffer -p`(프로그램이 원하면 bracketed paste) 뒤 Enter를 따로.
//!   글을 명령줄에 넣지 않으므로 인용할 것이 없다.

use serde::Serialize;

/// 레코드 구분자(ASCII RS). 화면 글자에 나오지 않는다.
const RS: char = '\u{1e}';

/// 모든 tmux 패널의 머리 줄(`RS id 붙은클라이언트수 창활성패널활성 창.패널 세션이름`)과 화면.
/// tmux가 없거나 서버가 없으면 아무것도 내지 않는다.
pub const SCAN_SCRIPT: &str = "command -v tmux >/dev/null 2>&1 || exit 0; \
tmux list-panes -a -F '#{pane_id} #{session_attached} #{window_active}#{pane_active} #{window_index}.#{pane_index} #{session_name}' 2>/dev/null \
| while read -r id a act w s; do printf '\\036%s %s %s %s %s\\n' \"$id\" \"$a\" \"$act\" \"$w\" \"$s\"; tmux capture-pane -p -t \"$id\" 2>/dev/null; done";

/// 서버의 tmux 패널 하나.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct RemotePane {
    /// tmux 패널 id(`%12`). 서버 안에서 유일하다.
    pub pane: String,
    pub session: String,
    /// `창번호.패널번호`.
    pub window: String,
    /// 이 세션에 붙은 클라이언트 수.
    pub attached: u32,
    /// 세션의 지금 창에서 지금 패널인지 — 세션에 붙은 클라이언트가 보는 패널.
    pub active: bool,
    /// 보이는 화면(위에서 아래로).
    pub lines: Vec<String>,
}

/// tmux 패널 id인지(`%` + 숫자). 명령에 넣기 전에 반드시 거른다.
pub fn is_pane_id(s: &str) -> bool {
    s.len() >= 2
        && s.len() <= 12
        && s.starts_with('%')
        && s[1..].bytes().all(|b| b.is_ascii_digit())
}

/// [`SCAN_SCRIPT`] 출력을 패널 목록으로. 꼴이 안 맞는 레코드는 버린다.
pub fn parse_scan(out: &str) -> Vec<RemotePane> {
    let mut panes = Vec::new();
    for rec in out.split(RS).skip(1) {
        let (head, body) = rec.split_once('\n').unwrap_or((rec, ""));
        let mut it = head.splitn(5, ' ');
        let (Some(pane), Some(attached), Some(act), Some(window), Some(session)) =
            (it.next(), it.next(), it.next(), it.next(), it.next())
        else {
            continue;
        };
        if !is_pane_id(pane) || session.is_empty() {
            continue;
        }
        let Ok(attached) = attached.parse::<u32>() else {
            continue;
        };
        let mut lines: Vec<String> = body
            .split('\n')
            .map(|l| l.trim_end_matches('\r').to_string())
            .collect();
        // capture-pane 끝 줄바꿈이 만든 빈 칸 하나.
        if lines.last().is_some_and(|l| l.is_empty()) {
            lines.pop();
        }
        panes.push(RemotePane {
            pane: pane.to_string(),
            session: session.to_string(),
            window: window.to_string(),
            attached,
            active: act == "11",
            lines,
        });
    }
    panes
}

/// 보낼 수 있는 키 — 메뉴 고르기에 필요한 것만.
fn tmux_key(k: &str) -> Option<&'static str> {
    Some(match k {
        "Up" => "Up",
        "Down" => "Down",
        "Enter" => "Enter",
        "Escape" => "Escape",
        "1" => "1",
        "2" => "2",
        "3" => "3",
        "4" => "4",
        "5" => "5",
        "6" => "6",
        "7" => "7",
        "8" => "8",
        "9" => "9",
        _ => return None,
    })
}

/// 키를 하나씩(사이에 잠깐 쉬며) 보내는 명령. 패널 id나 키가 허용 밖이면 None.
pub fn keys_script(pane: &str, keys: &[String]) -> Option<String> {
    if !is_pane_id(pane) || keys.is_empty() || keys.len() > 20 {
        return None;
    }
    let mut parts = Vec::new();
    for k in keys {
        parts.push(format!("tmux send-keys -t '{pane}' {}", tmux_key(k)?));
    }
    Some(parts.join(" && sleep 0.08 && "))
}

/// stdin으로 받은 글을 붙여넣고 Enter를 따로 보내는 명령. 버퍼 이름은 패널마다 따로.
pub fn paste_script(pane: &str) -> Option<String> {
    if !is_pane_id(pane) {
        return None;
    }
    let buf = format!("wt-agent-{}", &pane[1..]);
    Some(format!(
        "tmux load-buffer -b {buf} - && tmux paste-buffer -p -d -b {buf} -t '{pane}' && sleep 0.25 && tmux send-keys -t '{pane}' Enter"
    ))
}

/// 그 패널을 세션의 지금 창·패널로 만드는 명령(탭으로 붙을 때 그 패널이 보이게).
pub fn focus_script(pane: &str) -> Option<String> {
    if !is_pane_id(pane) {
        return None;
    }
    Some(format!(
        "tmux select-window -t '{pane}' && tmux select-pane -t '{pane}'"
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_panes_and_screens() {
        let out =
            "\u{1e}%0 1 11 0.0 mrs\nline one\n\n❯ 1. Yes\n\u{1e}%7 0 10 2.1 my session\nhello\n";
        let p = parse_scan(out);
        assert_eq!(p.len(), 2);
        assert_eq!(p[0].pane, "%0");
        assert_eq!(p[0].session, "mrs");
        assert_eq!(p[0].attached, 1);
        assert!(p[0].active);
        assert_eq!(p[0].lines, vec!["line one", "", "❯ 1. Yes"]);
        assert_eq!(p[1].session, "my session");
        assert_eq!(p[1].window, "2.1");
        assert!(!p[1].active);
        assert_eq!(p[1].lines, vec!["hello"]);
    }

    #[test]
    fn drops_malformed_records() {
        assert!(parse_scan("").is_empty());
        assert!(parse_scan("no tmux here\n").is_empty());
        assert!(parse_scan("\u{1e}%x 1 11 0.0 s\nx\n").is_empty());
        assert!(parse_scan("\u{1e}%1 one 11 0.0 s\nx\n").is_empty());
        assert!(parse_scan("\u{1e}%1 1 11\nx\n").is_empty());
    }

    #[test]
    fn pane_ids_are_checked() {
        assert!(is_pane_id("%0"));
        assert!(is_pane_id("%123"));
        assert!(!is_pane_id("%"));
        assert!(!is_pane_id("12"));
        assert!(!is_pane_id("%1;rm"));
        assert!(!is_pane_id("%1'"));
    }

    #[test]
    fn only_known_keys_are_sent() {
        let s = keys_script("%3", &["Down".into(), "Enter".into()]).unwrap();
        assert_eq!(
            s,
            "tmux send-keys -t '%3' Down && sleep 0.08 && tmux send-keys -t '%3' Enter"
        );
        assert_eq!(
            keys_script("%3", &["2".into()]).unwrap(),
            "tmux send-keys -t '%3' 2"
        );
        assert!(keys_script("%3", &["y".into()]).is_none());
        assert!(keys_script("%3", &["Enter; rm -rf /".into()]).is_none());
        assert!(keys_script("%3';x", &["Enter".into()]).is_none());
        assert!(keys_script("%3", &[]).is_none());
    }

    #[test]
    fn paste_and_focus_scripts() {
        assert_eq!(
            paste_script("%12").unwrap(),
            "tmux load-buffer -b wt-agent-12 - && tmux paste-buffer -p -d -b wt-agent-12 -t '%12' && sleep 0.25 && tmux send-keys -t '%12' Enter"
        );
        assert!(paste_script("x").is_none());
        assert_eq!(
            focus_script("%1").unwrap(),
            "tmux select-window -t '%1' && tmux select-pane -t '%1'"
        );
    }

    /// 실제 sh + tmux(전용 소켓)로 스크립트를 돌려 본다. tmux가 없으면 건너뛴다.
    /// 사용자 tmux 서버를 건드리지 않게 TMUX를 지우고 -L 전용 소켓만 쓴다.
    #[cfg(unix)]
    #[test]
    fn scan_script_runs_against_real_tmux() {
        use std::process::Command;
        let sock = format!("wt-agents-test-{}", std::process::id());
        // 다른 시험(pty)이 프로세스 전체의 TMUX_TMPDIR을 잠깐 바꾼다 — 소켓 폴더를 명령마다 직접 준다.
        let dir = std::env::temp_dir().join(&sock);
        let _ = std::fs::create_dir_all(&dir);
        let tmux = |args: &[&str]| {
            Command::new("tmux")
                .env_remove("TMUX")
                .env_remove("TMUX_PANE")
                .env("TMUX_TMPDIR", &dir)
                .arg("-L")
                .arg(&sock)
                .args(args)
                .output()
        };
        let Ok(o) = tmux(&[
            "-f",
            "/dev/null",
            "new-session",
            "-d",
            "-s",
            "probe",
            "-x",
            "60",
            "-y",
            "10",
            "printf 'hello agent\\n'; sleep 30",
        ]) else {
            return;
        };
        if !o.status.success() {
            return;
        }
        std::thread::sleep(std::time::Duration::from_millis(400));
        // 스크립트의 tmux가 전용 소켓을 쓰도록 감싼다.
        let script = SCAN_SCRIPT
            .replace("tmux list-panes", &format!("tmux -L {sock} list-panes"))
            .replace("tmux capture-pane", &format!("tmux -L {sock} capture-pane"));
        let out = Command::new("sh")
            .env_remove("TMUX")
            .env("TMUX_TMPDIR", &dir)
            .arg("-c")
            .arg(&script)
            .output()
            .unwrap();
        let _ = tmux(&["kill-server"]);
        let _ = std::fs::remove_dir_all(&dir);
        let panes = parse_scan(&String::from_utf8_lossy(&out.stdout));
        assert_eq!(panes.len(), 1, "{:?}", String::from_utf8_lossy(&out.stdout));
        assert_eq!(panes[0].session, "probe");
        assert!(panes[0].lines.iter().any(|l| l.contains("hello agent")));
    }
}
