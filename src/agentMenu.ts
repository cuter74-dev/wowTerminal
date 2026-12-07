// 에이전트 화면에서 메뉴(권한 질문·질문)와 미리보기를 읽는다 (#203 에이전트 지휘판).
// 에이전트 목록에서 탭을 옮기지 않고 답하려면 무엇을 묻는지, 고를 것이 무엇인지 알아야 한다.
// 상태 판정(aiActivity.ts)이 "답을 기다림"이라고 한 화면에만 쓴다 — 평범한 출력의 "1. …" 목록을
// 메뉴로 잘못 읽지 않게.
//
// 메뉴 모양(실측: src/test/fixtures/agents/)
// - Claude Code: ` ❯ 1. Yes` / `   2. Yes, and always allow …`(길면 다음 줄로 이어짐) / `   4. No`
//   폴더 신뢰 질문은 번호가 없다: ` ❯ No, exit` / `   Yes, I trust this folder` + `Enter to confirm`.
// - Codex: `› 1. Yes, proceed (y)` / `  2. …` / `  3. No, and tell Codex … (esc)`
// - Gemini CLI: 상자 안 `│ ● 1. Allow once │`
//
// 고르는 키(실제 Claude Code 2.1·Codex에서 확인): 번호 메뉴는 숫자 키 하나로 바로 고른다(Enter
// 필요 없음). 번호 없는 메뉴는 화살표로 옮긴 뒤 Enter.

export type MenuOption = { label: string; number: number | null; selected: boolean };
export type AgentMenu = { question: string[]; options: MenuOption[] };
/** 보낼 키 이름 — 탭은 터미널 바이트로, 서버 패널은 tmux 키 이름으로 바꾼다. */
export type MenuKey = "Up" | "Down" | "Enter" | "Escape" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9";

const MARKS = "❯›●>";
const NUMBERED = /^(\s*)([❯›●>]\s*)?(\d{1,2})\.\s+(\S.*)$/;
const SEPARATOR = /^[\s─━═╌┄┈╍┅┉╭╮╰╯┌┐└┘│┃|·•-]*$/;

/** 상자 테두리(│)를 벗긴 줄. 줄 끝 공백도 지운다. */
function unbox(l: string): string {
  return l.replace(/^\s*[│┃]/, " ").replace(/[│┃]\s*$/, "").trimEnd();
}
const lead = (l: string) => l.length - l.trimStart().length;
const isSeparator = (l: string) => SEPARATOR.test(l);

/** 메뉴 위의 질문 — 위로 올라가며 빈 줄·구분선을 빼고 최대 5줄. 대화 상자 위 테두리에서 멈춘다. */
function questionAbove(lines: string[], top: number): string[] {
  const out: string[] = [];
  for (let i = top - 1, seen = 0; i >= 0 && seen < 14 && out.length < 5; i--, seen++) {
    const raw = lines[i];
    const t = raw.trim();
    if (/^[─━]{12,}$/.test(t) || /^[╭┌]/.test(t)) break;
    if (!t || isSeparator(t) || /^Tip:/i.test(t)) continue;
    out.unshift(t);
  }
  return out;
}

function numberedMenu(lines: string[]): AgentMenu | null {
  // 화면 아래쪽에서 가장 아래 번호 줄을 찾는다.
  const from = Math.max(0, lines.length - 24);
  let last = -1;
  for (let i = lines.length - 1; i >= from; i--) {
    if (NUMBERED.test(lines[i])) {
      last = i;
      break;
    }
  }
  if (last < 0) return null;
  // 위로 올라가며 번호 줄과 이어지는 줄(선택지 글자보다 깊게 들여쓴 줄)을 모은다.
  type Opt = MenuOption & { col: number };
  const opts: Opt[] = [];
  let pendingCont: string[] = [];
  let top = last;
  for (let i = last; i >= from; i--) {
    const l = lines[i];
    const m = NUMBERED.exec(l);
    if (m) {
      const col = m[1].length + (m[2]?.length ?? 0) + m[3].length + 2;
      const label = [m[4].trim(), ...pendingCont].join(" ");
      pendingCont = [];
      opts.unshift({ label, number: Number(m[3]), selected: !!m[2] && MARKS.includes(m[2].trim()), col });
      top = i;
      continue;
    }
    const t = l.trim();
    // 다음(아래) 선택지의 들여쓰기보다 깊으면 위 선택지의 이어지는 줄이다.
    const below = opts[0];
    if (t && below && lead(l) >= below.col - 2 && lead(l) > 3 && !isSeparator(t)) {
      pendingCont.unshift(t);
      continue;
    }
    break;
  }
  // 가장 아래 선택지 밑에 이어지는 줄.
  const lastOpt = opts[opts.length - 1];
  if (lastOpt) {
    for (let i = last + 1; i < lines.length; i++) {
      const l = lines[i];
      const t = l.trim();
      if (!t || lead(l) < lastOpt.col || NUMBERED.test(l)) break;
      lastOpt.label += ` ${t}`;
    }
  }
  if (opts.length < 2) return null;
  for (let k = 1; k < opts.length; k++) if (opts[k].number !== opts[k - 1].number! + 1) return null;
  return {
    question: questionAbove(lines, top),
    options: opts.map(({ label, number, selected }) => ({ label, number, selected })),
  };
}

function plainMenu(lines: string[]): AgentMenu | null {
  // 번호 없는 메뉴는 "Enter to confirm/select" 안내 바로 위에 있다.
  const from = Math.max(0, lines.length - 8);
  let footer = -1;
  for (let i = lines.length - 1; i >= from; i--) {
    if (/Enter to (confirm|select)/.test(lines[i])) {
      footer = i;
      break;
    }
  }
  if (footer < 0) return null;
  let end = footer - 1;
  while (end >= 0 && !lines[end].trim()) end--;
  let start = end;
  while (start - 1 >= 0 && lines[start - 1].trim()) start--;
  const block = lines.slice(start, end + 1);
  if (block.length < 2 || block.length > 9) return null;
  const marked = block.filter((l) => /^\s*[❯›]\s/.test(l));
  if (marked.length !== 1) return null;
  const col = lead(marked[0]) + 2;
  const options: MenuOption[] = [];
  for (const l of block) {
    const m = /^(\s*)([❯›]\s+)?(\S.*)$/.exec(l);
    if (!m) return null;
    const c = m[1].length + (m[2] ? 2 : 0);
    if (Math.abs(c - col) > 1) return null;
    options.push({ label: m[3].trim(), number: null, selected: !!m[2] });
  }
  return { question: questionAbove(lines, start), options };
}

/** "답을 기다림" 화면의 메뉴. 고를 것이 보이지 않으면 null. */
export function parseAgentMenu(screen: string[]): AgentMenu | null {
  const lines = screen.map(unbox);
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  return numberedMenu(lines) ?? plainMenu(lines);
}

/** 선택지 하나를 고르는 키. 번호가 있으면 숫자 하나, 없으면 화살표로 옮겨 Enter. */
export function menuKeys(menu: AgentMenu, index: number): MenuKey[] {
  const o = menu.options[index];
  if (!o) return [];
  if (o.number != null && o.number >= 1 && o.number <= 9) return [String(o.number) as MenuKey];
  const cur = Math.max(0, menu.options.findIndex((x) => x.selected));
  const d = index - cur;
  return [...Array<MenuKey>(Math.abs(d)).fill(d > 0 ? "Down" : "Up"), "Enter"];
}

/** 키 이름 → 터미널에 보낼 바이트. */
export function keyBytes(k: MenuKey): string {
  switch (k) {
    case "Up":
      return "\x1b[A";
    case "Down":
      return "\x1b[B";
    case "Enter":
      return "\r";
    case "Escape":
      return "\x1b";
    default:
      return k;
  }
}

/**
 * 에이전트 화면의 마지막 몇 줄 — 입력란·꼬리말을 빼고 대화의 끝을 보인다.
 * Claude Code는 입력 상자(가로줄 두 개 사이), Codex는 `› ` 입력 줄, Gemini CLI는 `╭` 상자부터 아래를 뺀다.
 */
export function agentPreview(screen: string[], max = 6): string[] {
  const lines = screen.map(unbox);
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  let cut = lines.length;
  const from = Math.max(0, lines.length - 10);
  let rules = 0;
  for (let i = lines.length - 1; i >= from; i--) {
    const t = lines[i].trim();
    if (/^[─━]{20,}(?:\s.*)?$/.test(t)) {
      rules++;
      cut = i;
      if (rules === 2) break;
      continue;
    }
    if (/^›\s/.test(t) || /^[╭┌]/.test(t)) {
      cut = i;
      break;
    }
  }
  const out: string[] = [];
  for (let i = cut - 1; i >= 0 && out.length < max; i--) {
    const t = lines[i].trimEnd();
    // 오른쪽에 붙은 안내(` … ◉ xhigh · /effort`)는 대화가 아니다.
    if (!t.trim() || isSeparator(t.trim()) || lead(t) > 30) continue;
    out.unshift(t.replace(/^\s+/, (s) => (s.length > 2 ? "  " : "")));
  }
  return out;
}
