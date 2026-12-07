// 활성 터미널(leaf pane)의 버퍼 읽기 / 입력 주입을 컴포넌트 트리 밖에서 접근하기 위한
// 모듈 레벨 레지스트리. AIPanel이 포커스된 패널의 출력을 컨텍스트로 가져오거나,
// AI가 제안한 명령을 그 패널에 입력할 때 사용한다.

export interface TerminalHandle {
  /** 최근 maxLines 줄의 화면/스크롤백 텍스트 (trim된 빈 줄 제거). */
  getRecentText: (maxLines?: number) => string;
  /** 지금 보이는 화면 줄(위에서 아래로, 스크롤백 제외). 에이전트 메뉴·미리보기 읽기용(#203). */
  getScreen?: () => string[];
  /** 텍스트를 그 세션에 입력으로 보냄 (예: AI 제안 명령). 개행은 호출자가 포함. */
  sendInput: (text: string) => void;
  /** 붙여넣기처럼 입력 — bracketed paste 모드면 감싸서 보내 셸이 Enter 전까지 여러 줄을
   *  붙잡아 둔다. 개행은 \r로 정규화된다(xterm `paste`). (#172) */
  paste: (text: string) => void;
  /** 셸(또는 전면 프로그램)이 bracketed paste 모드(DECSET 2004)를 켰는지. */
  bracketedPaste: () => boolean;
  /** 컨테이너 크기에 맞춰 다시 fit (탭 전환/표시 시 — display:none에서 복귀 후 필요). */
  fit: () => void;
  /** 이 터미널에 키보드 포커스를 준다 (탭 전환 시 클릭 없이 바로 입력되도록). */
  focus: () => void;
  /** 현재 화면+스크롤백을 ANSI 포함 문자열로 직렬화 (세션 인계 시 새 창 복원용). */
  serialize: () => string;
  /** OSC 7로 추적한 셸 현재 작업 디렉토리 (없으면 null). 파일 브라우저 시작 위치용. */
  getCwd: () => string | null;
}

const registry = new Map<string, TerminalHandle>();

export function registerTerminal(id: string, handle: TerminalHandle): void {
  registry.set(id, handle);
}

export function unregisterTerminal(id: string): void {
  registry.delete(id);
}

export function getTerminal(id: string | null | undefined): TerminalHandle | undefined {
  if (!id) return undefined;
  return registry.get(id);
}

/** AI 명령 카드 → 터미널 입력 (#172). Enter는 사용자가 누른다 — 어떤 줄도 미리 실행되면 안 된다.
 *  여러 줄을 원문으로 쓰면 줄바꿈마다 Enter가 되므로, bracketed paste가 켜져 있을 때만 그 길로
 *  보낸다(셸이 Enter 전까지 모든 줄을 붙잡아 둔다). 꺼져 있으면(sh, 옛 bash) 막을 방법이 없어
 *  보내지 않고 false를 돌려준다. */
export function insertCommand(handle: TerminalHandle, code: string): boolean {
  const text = code.replace(/\r\n?/g, "\n");
  if (!text.includes("\n")) {
    handle.sendInput(text);
    return true;
  }
  if (!handle.bracketedPaste()) return false;
  handle.paste(text);
  return true;
}

// --- 입력 브로드캐스트 (#59): 켜면 한 패널에 친 입력을 다른 모든 패널에도 보낸다. ---
let broadcastEnabled = false;
export function setBroadcastEnabled(v: boolean): void {
  broadcastEnabled = v;
}
export function isBroadcastEnabled(): boolean {
  return broadcastEnabled;
}
/** origin을 제외한 모든 등록 터미널에 text를 입력으로 보낸다(브로드캐스트 ON일 때만).
 *  sendInput은 PTY로 직접 쓰므로 대상 패널의 onData를 다시 거치지 않아 루프가 없다. */
export function broadcastInput(originId: string, text: string): void {
  if (!broadcastEnabled) return;
  registry.forEach((h, id) => {
    if (id !== originId) h.sendInput(text);
  });
}

// --- 앱 종료/업데이트 중 표시 (#153) ---
// 세션 데몬이 도입되면서 "pane 언마운트 = 세션 kill"이라는 기존 가정이 깨졌다:
//  - 사용자가 pane/탭을 닫으면 → 의도된 종료이므로 kill 한다(종전과 동일).
//  - 앱이 업데이트로 relaunch되거나 창이 닫히면 → **kill하면 안 된다**. 세션은 데몬에
//    남아 있어야 하고, 새로 뜬 UI가 다시 attach한다(그게 이 기능의 전부다).
// 둘 다 React 언마운트로 보이므로, 앱 종료 경로에서 이 플래그를 세워 구분한다.
let appTeardown = false;
export function markAppTeardown(): void {
  appTeardown = true;
}
export function isAppTeardown(): boolean {
  return appTeardown;
}

// 세션 인계 보호는 백엔드(SshManager/PtyManager의 detach_guard)에서 처리한다.
// 원본 창의 kill 명령은 그대로 보내되, 백엔드가 인계된 세션의 첫 kill을 무시한다.
