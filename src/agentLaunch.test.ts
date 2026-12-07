// 에이전트 띄우기 입력 (#203). 실제 sh로 인용이 깨지지 않는지도 본다.
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import {
  agentCommandLine,
  canWorktree,
  launchLine,
  sessionNameFor,
  shPath,
  sshLaunchInput,
  type LaunchTask,
} from "./agentLaunch";

const task = (p: Partial<LaunchTask> = {}): LaunchTask => ({
  where: "h1",
  folder: "~/work/movieProject",
  agent: "claude",
  command: "claude",
  task: "",
  worktree: false,
  ...p,
});

describe("이름·경로", () => {
  it("세션 이름은 폴더 이름에서, 겹치면 -2", () => {
    expect(sessionNameFor("~/work/movieProject", new Set())).toBe("movieProject");
    expect(sessionNameFor("~/work/movieProject/", new Set(["movieProject"]))).toBe("movieProject-2");
    expect(sessionNameFor("~/a b.c", new Set())).toBe("abc");
    expect(sessionNameFor("~", new Set(["agent"]))).toBe("agent-2");
  });
  it("~는 홈으로 펼쳐지게", () => {
    expect(shPath("~")).toBe(`"$HOME"`);
    expect(shPath("~/x y")).toBe(`"$HOME"/'x y'`);
    expect(shPath("/srv/it's")).toBe(`'/srv/it'\\''s'`);
  });
  it("worktree는 이름 있는 폴더에서만", () => {
    expect(canWorktree("~/proj")).toBe(true);
    expect(canWorktree("~")).toBe(false);
    expect(canWorktree("")).toBe(false);
    expect(canWorktree("/")).toBe(false);
  });
});

describe("실행 줄", () => {
  it("첫 지시는 인용해서 붙이고, 줄바꿈은 한 줄로", () => {
    expect(agentCommandLine(task({ task: "fix the 'login' bug\nthen test" }))).toBe(
      `claude 'fix the '\\''login'\\'' bug then test'`,
    );
    expect(agentCommandLine(task({ agent: "codex", command: "codex --full-auto", task: "x" }))).toBe("codex --full-auto 'x'");
    expect(agentCommandLine(task({ agent: "gemini", command: "gemini", task: "x" }))).toBe("gemini -i 'x'");
    expect(agentCommandLine(task({ command: "  " }))).toBe("claude");
  });
  it("폴더로 간 뒤에만 띄운다, worktree는 옆 폴더에", () => {
    expect(launchLine(task({ task: "hi" }), "movieProject")).toBe(`cd "$HOME"/'work/movieProject' && claude 'hi'`);
    expect(launchLine(task({ worktree: true }), "movieProject-2")).toBe(
      `cd "$HOME"/'work/movieProject' && git worktree add -b 'wt/movieProject-2' "$HOME"/'work/movieProject-movieProject-2' && cd "$HOME"/'work/movieProject-movieProject-2' && claude`,
    );
    expect(launchLine(task({ folder: "~", worktree: true }), "agent")).toBe(`cd "$HOME" && claude`);
  });
});

describe("서버 입력", () => {
  it("sh -c로 감싸고 Enter로 끝난다", () => {
    const s = sshLaunchInput("movieProject", "cd x && claude 'a b'");
    expect(s.startsWith("sh -c '")).toBe(true);
    expect(s.endsWith("\r")).toBe(true);
    expect(sshLaunchInput("bad;name", "x")).toContain("n=badname;");
  });
  it("실제 sh가 tmux 명령을 의도한 인자로 받는다", () => {
    // tmux 대신 인자를 찍는 가짜 함수로 스크립트를 돌린다 — has-session은 'mp'만 있다고 답한다.
    const input = sshLaunchInput("mp", `cd "$HOME"/'w s' && claude 'it'\\''s'`).replace(/\r$/, "");
    const script = execFileSync("sh", ["-c", `printf '%s' ${input.slice("sh -c ".length)}`]).toString();
    const fake =
      `tmux() { if [ "$1" = has-session ]; then [ "$3" = "=mp" ]; return; fi; printf '[%s]' "$@"; echo; }; ` +
      script.replace("exec tmux", "tmux");
    const out = execFileSync("sh", ["-c", fake]).toString().trim().split("\n");
    expect(out[0]).toBe("[new-session][-d][-s][mp-2]");
    expect(out[1]).toBe(`[send-keys][-t][=mp-2:][-l][cd "$HOME"/'w s' && claude 'it'\\''s']`);
    expect(out[2]).toBe("[send-keys][-t][=mp-2:][Enter]");
    expect(out[3]).toBe("[attach-session][-t][=mp-2]");
  });
});
