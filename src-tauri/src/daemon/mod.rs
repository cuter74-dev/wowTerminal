//! 세션 데몬 (#153) — 업데이트/재시작에도 세션이 살아남게 한다.
//!
//! 앱(UI)은 언제든 재시작될 수 있지만(자동 업데이트의 `relaunch()`), 세션은 살아 있어야 한다.
//! 그래서 PTY(추후 SSH/SFTP)를 **UI보다 오래 사는 별도 프로세스**가 소유하고, UI는 로컬
//! 소켓으로 붙어 명령을 위임하고 이벤트를 받는다. 재시작 후에는 살아있는 세션에 다시 attach한다.
//!
//! 데몬은 별도 바이너리가 아니라 **같은 실행 파일의 `--daemon` 모드**다(`main.rs`) — 기존
//! 매니저·스토어를 그대로 재사용하기 위함.
//!
//! Phase 1은 유닉스(macOS/Linux)의 Unix 도메인 소켓만 지원한다. Windows(명명 파이프)는
//! 다음 단계이며, 그때까지 Windows는 기존 인프로세스 경로로 동작한다(무회귀).

pub mod proto;

#[cfg(unix)]
pub mod client;
#[cfg(unix)]
pub mod login;
#[cfg(unix)]
pub mod server;

/// 프로토콜 버전. **append-only로만 올린다** — 앱이 업데이트돼도 구버전 데몬이 살아있는 채
/// 새 UI가 붙는 것이 이 기능의 핵심이라, 기존 메시지의 의미를 바꾸면 안 된다.
///
/// - 1: 로컬 PTY (#153)
/// - 2: SSH 세션(SshConnect/Write/Resize/Kill/RemoteCwd/TmuxSessions/ProbeSystem), 세션 인계
///   보호(MarkDetached), 종료 요청(Shutdown), 이벤트 SshOutput (#160). UI는 hello 응답의 버전이
///   2 미만이면 이 요청들을 보내지 않는다 — 구버전 데몬은 모르는 op에 엉뚱한 id로 답해
///   요청이 영영 응답을 못 받기 때문이다.
/// - 3: 로컬 PTY 작업 폴더 조회(PtyCwd, #168). UI는 3 미만이면 보내지 않고 폴백한다.
/// - 4: SSH 세션에 붙여넣은 이미지 올리기(SshUploadBytes, #192). UI는 4 미만이면 보내지 않고
///   SFTP로 올린다.
pub const PROTOCOL_VERSION: u32 = 4;
