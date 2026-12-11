//! 로그아웃 뒤 남은 세션 데몬 알아보기 (#205).
//!
//! 데몬은 앱이 다시 켜져도 셸이 살도록 `setsid`로 떼어 띄운다(#153). 그래서 macOS에서
//! **로그아웃해도 살아남는다**. 다시 로그인하면 그 데몬과 셸은 옛 로그인(audit) 세션에 남는데,
//! macOS는 사용자 이름 조회 · DNS · 키체인 같은 시스템 서비스를 로그인 세션에 묶어 두므로
//! 옛 세션의 프로세스는 이것들에 닿지 못한다. 실측(12-11): `whoami`가 이름 대신 `501`,
//! 인터넷과 이름으로 하는 SSH 접속이 안 됨. 새 로그인의 앱이 그 데몬에 다시 붙으면 새 탭도 같다.
//!
//! 알아보는 법: 데몬 프로세스가 **지금 콘솔 로그인보다 먼저** 떴으면 옛 로그인의 데몬이다.
//! 데몬은 앱이 띄우고 앱은 로그인 안에서만 돌므로, 같은 로그인의 데몬은 로그인 뒤에 뜬다.
//! 구버전 데몬도 판단할 수 있게 데몬에게 묻지 않고 바깥에서 본다(소켓 상대 pid의 시작 시각,
//! utmpx의 콘솔 로그인 시각). macOS만 — Linux는 로그인 세션이 DNS 등을 막지 않고, Windows는
//! 데몬이 없다.

/// 로그인 직후 로그인 항목으로 켜진 앱이 utmpx 기록보다 먼저 데몬을 띄울 수 있으므로 여유를 둔다.
/// 옛 로그인의 데몬은 보통 몇 시간 · 며칠 먼저 떠 있다.
pub const MARGIN_SECS: i64 = 120;

/// 데몬이 지금 로그인보다 (여유를 넘겨) 먼저 떴는가.
pub fn started_before_login(daemon_start: i64, login: i64) -> bool {
    daemon_start + MARGIN_SECS < login
}

/// 소켓 상대(데몬)가 옛 로그인의 데몬인가. 어느 하나라도 알 수 없으면 `false`(지금처럼 쓴다).
pub fn is_stale(peer_pid: Option<i32>) -> bool {
    #[cfg(target_os = "macos")]
    {
        let (Some(pid), Some(user)) = (peer_pid, current_user()) else {
            return false;
        };
        let (Some(start), Some(login)) = (process_start(pid), console_login(&user)) else {
            return false;
        };
        started_before_login(start, login)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = peer_pid;
        false
    }
}

/// 프로세스가 시작한 시각(유닉스 초).
#[cfg(target_os = "macos")]
pub fn process_start(pid: i32) -> Option<i64> {
    let mut info: libc::proc_bsdinfo = unsafe { std::mem::zeroed() };
    let size = std::mem::size_of::<libc::proc_bsdinfo>() as libc::c_int;
    let n = unsafe {
        libc::proc_pidinfo(
            pid,
            libc::PROC_PIDTBSDINFO,
            0,
            &mut info as *mut _ as *mut libc::c_void,
            size,
        )
    };
    (n == size).then_some(info.pbi_start_tvsec as i64)
}

/// 이 사용자의 지금 콘솔(화면) 로그인 시각(유닉스 초). 로그아웃하면 그 기록은 지워지고
/// 다시 로그인할 때 새로 생긴다. 화면 잠금 · 풀기로는 바뀌지 않는다.
#[cfg(target_os = "macos")]
pub fn console_login(user: &str) -> Option<i64> {
    // getutxent는 프로세스 전역 커서를 쓴다 — 앱 시작 때 한 번만 부르므로 잠금으로 충분하다.
    static LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _g = LOCK.lock().ok()?;
    let mut latest: Option<i64> = None;
    unsafe {
        libc::setutxent();
        loop {
            let e = libc::getutxent();
            if e.is_null() {
                break;
            }
            let e = &*e;
            if e.ut_type != libc::USER_PROCESS {
                continue;
            }
            if cstr(&e.ut_line) != "console" || cstr(&e.ut_user) != user {
                continue;
            }
            let t = e.ut_tv.tv_sec as i64;
            latest = Some(latest.map_or(t, |l| l.max(t)));
        }
        libc::endutxent();
    }
    latest
}

/// 이 프로세스의 사용자 이름. 앱은 지금 로그인 안에서 돌므로 조회가 된다.
#[cfg(target_os = "macos")]
fn current_user() -> Option<String> {
    let pw = unsafe { libc::getpwuid(libc::getuid()) };
    if !pw.is_null() {
        let name = unsafe { std::ffi::CStr::from_ptr((*pw).pw_name) };
        if let Ok(s) = name.to_str() {
            if !s.is_empty() {
                return Some(s.to_string());
            }
        }
    }
    std::env::var("USER").ok().filter(|s| !s.is_empty())
}

#[cfg(target_os = "macos")]
fn cstr(buf: &[libc::c_char]) -> String {
    let bytes: Vec<u8> = buf
        .iter()
        .take_while(|&&c| c != 0)
        .map(|&c| c as u8)
        .collect();
    String::from_utf8_lossy(&bytes).into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stale_only_when_daemon_started_well_before_login() {
        let login = 1_765_421_040; // 12-11 11:44
        assert!(
            started_before_login(login - 16 * 86_400, login),
            "11-25에 뜬 데몬은 옛 로그인의 것"
        );
        assert!(started_before_login(login - MARGIN_SECS - 1, login));
        // 로그인 직후 로그인 항목이 utmpx 기록보다 조금 먼저 띄운 데몬은 옛 것이 아니다.
        assert!(!started_before_login(login - 30, login));
        assert!(!started_before_login(login - MARGIN_SECS, login));
        assert!(
            !started_before_login(login + 600, login),
            "로그인 뒤에 뜬 데몬"
        );
    }

    #[test]
    fn unknown_peer_is_never_stale() {
        assert!(!is_stale(None));
        assert!(
            !is_stale(Some(-1)),
            "없는 pid는 시작 시각을 몰라 그대로 쓴다"
        );
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn reads_own_start_time_and_console_login() {
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_secs() as i64;
        let start = process_start(std::process::id() as i32).expect("own start time");
        assert!(
            start <= now && start > now - 86_400,
            "시험 프로세스는 방금 떴다: {start} / {now}"
        );
        assert_eq!(process_start(-1), None);
        // 화면 로그인이 없는 환경(CI 등)에서는 None일 수 있다. 있으면 지금보다 앞이어야 한다.
        if let Some(user) = current_user() {
            if let Some(login) = console_login(&user) {
                assert!(login <= now, "로그인 시각이 미래: {login}");
                // 이 시험 프로세스는 지금 로그인 안에서 떴으므로 옛 것으로 보면 안 된다.
                assert!(!is_stale(Some(std::process::id() as i32)));
            }
        }
    }
}
