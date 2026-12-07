// 에이전트 띄우기 (#203): 작업 하나 = 새 탭 하나. 이 파일은 셸에 보낼 입력을 만드는 순수 함수다.
//
// - 서버: 새 tmux 세션을 만들고 그 안의 대화형 셸에 명령을 입력한 뒤 붙는다(#191 시작 명령과 같은
//   방식 — rc가 읽힌 PATH에서 에이전트를 찾는다). 같은 이름의 세션이 이미 있으면 뒤에 -2, -3 …을
//   붙인 새 이름을 쓴다 — 돌고 있는 세션에 글자를 입력하지 않는다. 바뀐 이름은 탭이 tmux 상태줄로
//   알아챈다(#202).
// - 로컬: 새 탭의 셸에 바로 입력한다(로컬 탭은 세션 데몬이 지켜 준다).
// 폴더로 못 가면(cd 실패) 에이전트를 띄우지 않는다 — 엉뚱한 폴더(홈)에서 에이전트가 일하지 않게.
import { shQuote } from "./hostStartup";
import type { AgentKind } from "./aiActivity";

export type LaunchTask = {
  /** "local" 또는 저장된 호스트 id. */
  where: string;
  folder: string;
  agent: AgentKind;
  /** 에이전트 실행 명령(플래그 포함 가능). */
  command: string;
  /** 첫 지시. 비면 에이전트만 띄운다. */
  task: string;
  /** 작업마다 git worktree를 따로 만든다. */
  worktree: boolean;
};

export const AGENT_COMMANDS: Record<AgentKind, string> = { claude: "claude", codex: "codex", gemini: "gemini" };

/** 셸 경로 인용. `~`·`~/…`는 홈으로 펼쳐지게 "$HOME"을 쓴다. */
export function shPath(p: string): string {
  const s = p.trim();
  if (s === "~") return `"$HOME"`;
  if (s.startsWith("~/")) return `"$HOME"/${shQuote(s.slice(2))}`;
  return shQuote(s);
}

/** 폴더의 마지막 이름(없으면 ""). */
export function folderBase(folder: string): string {
  const s = folder.trim().replace(/\/+$/, "");
  if (!s || s === "~" || s === "." || s === "..") return "";
  return s.split("/").pop() ?? "";
}

/** worktree를 만들 수 있는 폴더인지 — 이름이 있는 폴더여야 옆에 `<이름>-<세션>`을 만든다. */
export function canWorktree(folder: string): boolean {
  return folderBase(folder) !== "";
}

/** tmux 세션·브랜치에 쓸 이름: 폴더 이름에서 안전한 글자만, `used`와 겹치지 않게 -2, -3 …. */
export function sessionNameFor(folder: string, used: ReadonlySet<string>): string {
  const base = folderBase(folder).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 24) || "agent";
  if (!used.has(base)) return base;
  for (let i = 2; ; i++) if (!used.has(`${base}-${i}`)) return `${base}-${i}`;
}

/** 에이전트 실행 줄. Gemini CLI는 첫 지시를 `-i`로 받는다(대화형으로 남는다). */
export function agentCommandLine(t: Pick<LaunchTask, "agent" | "command" | "task">): string {
  const cmd = t.command.replace(/[\r\n]+/g, " ").trim() || AGENT_COMMANDS[t.agent];
  const task = t.task.replace(/\s*[\r\n]+\s*/g, " ").trim();
  if (!task) return cmd;
  const flag = t.agent === "gemini" && !/\s-i$/.test(cmd) ? " -i" : "";
  return `${cmd}${flag} ${shQuote(task)}`;
}

/** 폴더로 가서(필요하면 worktree를 만들어 그리로) 에이전트를 띄우는 한 줄. */
export function launchLine(t: LaunchTask, name: string): string {
  const parts = [`cd ${shPath(t.folder || "~")}`];
  if (t.worktree && canWorktree(t.folder)) {
    const dir = `${t.folder.trim().replace(/\/+$/, "")}-${name}`;
    parts.push(`git worktree add -b ${shQuote(`wt/${name}`)} ${shPath(dir)}`, `cd ${shPath(dir)}`);
  }
  parts.push(agentCommandLine(t));
  return parts.join(" && ");
}

/**
 * 서버 탭에 보낼 입력: 겹치지 않는 이름으로 tmux 세션을 만들고, 그 셸에 `line`을 입력하고, 붙는다.
 * 사용자 로그인 셸이 무엇이든 되게 `sh -c`로 감싼다.
 */
export function sshLaunchInput(name: string, line: string): string {
  const n = name.replace(/[^A-Za-z0-9_-]/g, "") || "agent";
  const script =
    `n=${n}; i=2; while tmux has-session -t "=$n" 2>/dev/null; do n=${n}-$i; i=$((i+1)); done; ` +
    `tmux new-session -d -s "$n" && tmux send-keys -t "=$n:" -l ${shQuote(line)} && tmux send-keys -t "=$n:" Enter; ` +
    `exec tmux attach-session -t "=$n"`;
  return `sh -c ${shQuote(script)}\r`;
}

/** 로컬 탭에 보낼 입력. */
export function localLaunchInput(line: string): string {
  return `${line}\r`;
}
