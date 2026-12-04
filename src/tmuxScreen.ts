// SSH 탭이 붙어 있는 tmux 세션 알아채기 (#202). tmux 세션 고르기(⌘⇧K)나 호스트 설정으로 붙인 세션만
// 기억하던 것을, `tmux attach`를 직접 입력하거나 tmux 안에서 세션을 바꿔도 알아채게 한다. 그래야
// 연결이 끊긴 뒤 재접속(Enter)이나 앱 재시작 때 그 세션으로 다시 들어간다(#90/#96).
//
// 화면 글자만 본다 — SSH 요청은 세션 데몬을 거치는데, 이미 떠 있는 옛 데몬은 세션이 남아 있는 동안
// 바뀌지 않아 새 조회 요청을 넣으면 오래도록 못 쓴다. 대신 tmux 상태줄(기본 status-left
// `[#{session_name}] `)을 읽고, 그 이름을 서버 세션 목록(ssh_tmux_sessions, 데몬 v2부터)과 맞춰 본다.
// 목록에 맞는 세션이 있을 때만 인정하므로 다른 프로그램이 `[...]`를 그려도 무시된다.

/** 앱이 셸에 입력으로 보내는 tmux 명령에 넣어도 되는 이름(TmuxPicker sanitize와 같은 규칙). */
export function isSafeTmuxName(name: string): boolean {
  return /^[A-Za-z0-9_@-]{1,64}$/.test(name);
}

/** tmux 상태줄로 보이는 줄. 대체 화면의 맨 아래 줄(기본) 또는 맨 위 줄(status-position top)이
 *  `[`로 시작하고 창 목록(`0:bash*`)이 보이면 그 줄, 아니면 null. */
export function tmuxStatusLine(lines: string[]): string | null {
  const looks = (s: string | undefined) =>
    !!s && s.startsWith("[") && /\d+:\S/.test(s.slice(0, 120));
  const last = lines[lines.length - 1];
  if (looks(last)) return last!;
  if (looks(lines[0])) return lines[0]!;
  return null;
}

/** 이보다 짧게 겹치면 잘린 이름으로 보지 않는다 — `[` 뒤 한두 글자는 우연히 겹친다. */
const MIN_PREFIX = 3;

/** 상태줄과 서버 세션 이름을 맞춘다.
 *  - `[이름]`으로 시작하면 그 이름(여럿이면 가장 긴 것).
 *  - tmux는 status-left를 기본 10칸으로 잘라(`status-left-length`) `[movieProj0:bash*`처럼 이름
 *    앞부분만 보인다. 보이는 앞부분과 가장 길게 겹치는 세션이 하나뿐일 때만 그 이름.
 *  모르겠으면 null. */
export function matchTmuxSession(statusLine: string, names: string[]): string | null {
  if (!statusLine.startsWith("[")) return null;
  const rest = statusLine.slice(1);
  const exact = names.filter((n) => n && rest.startsWith(`${n}]`));
  if (exact.length) return exact.reduce((a, b) => (b.length > a.length ? b : a));
  let best: string | null = null;
  let bestLen = 0;
  let tie = false;
  for (const n of names) {
    if (!n) continue;
    const target = `${n}] `;
    let k = 0;
    while (k < target.length && k < rest.length && rest[k] === target[k]) k++;
    // 이름 전체가 겹쳤는데 `]`가 없으면 다른(더 긴) 이름이다 — 잘린 경우는 이름 중간에서 끊긴다.
    if (k < MIN_PREFIX || k >= n.length) continue;
    if (k > bestLen) {
      best = n;
      bestLen = k;
      tie = false;
    } else if (k === bestLen) {
      tie = true;
    }
  }
  return tie ? null : best;
}

/** tmux 클라이언트가 끝나며 남기는 줄: `[detached (from session X)]`, `[exited]`, `[server exited]`,
 *  `[lost tty]`, `[terminated]`. 화면 아래쪽 줄에 있으면 사용자가 tmux를 떠난 것이다. */
export function tmuxLeftMarker(lines: string[]): boolean {
  const re = /^\[(detached\b[^\]]*|exited|server exited\b[^\]]*|lost tty|terminated)\]$/;
  const tail = lines.map((l) => l.trim()).filter(Boolean).slice(-8);
  return tail.some((l) => re.test(l));
}

/** 상태줄을 보고 기억할 세션 이름을 정한다. 바뀔 것이 없거나 모르면 null.
 *  - 이미 기억한 이름과 맞으면 서버에 묻지 않는다.
 *  - 아니면 서버 세션 목록을 받아 맞춘다(앱이 명령에 넣을 수 없는 이름은 버린다). */
export async function resolveTmuxSession(
  statusLine: string,
  known: string | null,
  listNames: () => Promise<string[] | null>,
): Promise<string | null> {
  if (known && matchTmuxSession(statusLine, [known]) === known) return null;
  let names: string[] | null;
  try {
    names = await listNames();
  } catch {
    return null;
  }
  if (!names?.length) return null;
  const name = matchTmuxSession(statusLine, names);
  if (!name || name === known || !isSafeTmuxName(name)) return null;
  return name;
}
