// 에이전트 메뉴·미리보기 읽기 (#203). 기준 화면은 agentScan.test.ts와 같은 실측 화면이다.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { agentPreview, keyBytes, menuKeys, parseAgentMenu } from "./agentMenu";

const screen = (name: string) =>
  readFileSync(join(__dirname, "test/fixtures/agents", `${name}.txt`), "utf8").split("\n");

describe("parseAgentMenu", () => {
  it("Claude Code 권한 질문 — 번호 선택지, 두 줄로 이어진 선택지, 질문", () => {
    const m = parseAgentMenu(screen("claude-blocked"))!;
    expect(m.options.map((o) => o.number)).toEqual([1, 2, 3, 4]);
    expect(m.options[0]).toEqual({ label: "Yes", number: 1, selected: true });
    expect(m.options[1].label).toBe("Yes, and always allow access to ~/project from this project");
    expect(m.options[3].label).toBe("No");
    expect(m.question).toContain("Do you want to proceed?");
    expect(m.question).toContain("touch wt_probe.txt");
    expect(m.question.some((q) => q.startsWith("Tip:"))).toBe(false);
  });
  it("Claude Code 폴더 신뢰 — 번호 없는 선택지", () => {
    const m = parseAgentMenu(screen("claude-trust"))!;
    expect(m.options).toEqual([
      { label: "No, exit", number: null, selected: true },
      { label: "Yes, I trust this folder", number: null, selected: false },
    ]);
    expect(m.question).toContain("Security guide");
  });
  it("Codex 승인 질문", () => {
    const m = parseAgentMenu(screen("codex-blocked"))!;
    expect(m.options.map((o) => o.label)).toEqual([
      "Yes, proceed (y)",
      "Yes, and don't ask again for commands that start with `touch wt_probe.txt` (p)",
      "No, and tell Codex what to do differently (esc)",
    ]);
    expect(m.options[0].selected).toBe(true);
    expect(m.question).toContain("$ touch wt_probe.txt");
    expect(m.question).toContain("Would you like to run the following command?");
  });
  it("Gemini CLI — 상자 안 선택지, 위쪽의 번호 붙은 안내는 메뉴가 아니다", () => {
    const m = parseAgentMenu(screen("gemini-blocked"))!;
    expect(m.options.map((o) => o.label)).toEqual(["Allow once", "Allow for this session", "No, suggest changes (esc)"]);
    expect(m.options[0].selected).toBe(true);
    expect(m.question).toContain("Allow execution of: 'touch'?");
  });
  it("메뉴가 없으면 null", () => {
    expect(parseAgentMenu(screen("claude-idle"))).toBeNull();
    expect(parseAgentMenu(screen("codex-idle"))).toBeNull();
    expect(parseAgentMenu(["1. only one", ""])).toBeNull();
    expect(parseAgentMenu(["  1. a", "  3. b"])).toBeNull();
  });
});

describe("menuKeys", () => {
  it("번호가 있으면 숫자 하나", () => {
    const m = parseAgentMenu(screen("claude-blocked"))!;
    expect(menuKeys(m, 0)).toEqual(["1"]);
    expect(menuKeys(m, 3)).toEqual(["4"]);
  });
  it("번호가 없으면 화살표로 옮겨 Enter", () => {
    const m = parseAgentMenu(screen("claude-trust"))!;
    expect(menuKeys(m, 1)).toEqual(["Down", "Enter"]);
    expect(menuKeys(m, 0)).toEqual(["Enter"]);
    const up = { question: [], options: [{ label: "a", number: null, selected: false }, { label: "b", number: null, selected: false }, { label: "c", number: null, selected: true }] };
    expect(menuKeys(up, 0)).toEqual(["Up", "Up", "Enter"]);
    expect(menuKeys(up, 9)).toEqual([]);
  });
  it("터미널 바이트", () => {
    expect(["Up", "Down", "Enter", "Escape", "2"].map((k) => keyBytes(k as never))).toEqual(["\x1b[A", "\x1b[B", "\r", "\x1b", "2"]);
  });
});

describe("agentPreview", () => {
  it("Claude Code — 입력 상자와 꼬리말을 빼고 대화 끝", () => {
    const p = agentPreview(screen("claude-working"));
    expect(p[p.length - 1]).toMatch(/Zigzagging/);
    expect(p.some((l) => l.includes("manual mode"))).toBe(false);
    expect(p.some((l) => l.includes("Run the shell command"))).toBe(true);
  });
  it("Codex — `›` 입력 줄 아래를 뺀다", () => {
    const p = agentPreview(screen("codex-idle"));
    expect(p.some((l) => l.includes("Ask Codex to do anything"))).toBe(false);
    expect(p[p.length - 1]).toMatch(/\/review/);
  });
  it("Gemini CLI — 입력 상자 아래를 뺀다", () => {
    const p = agentPreview(screen("gemini-idle"));
    expect(p.some((l) => l.includes("Type your message"))).toBe(false);
    expect(p[p.length - 1]).toMatch(/\/help/);
  });
  it("이름 붙인 세션의 입력 상자도 뺀다", () => {
    const p = agentPreview(screen("claude-idle-named"));
    expect(p.some((l) => l.includes("refactor the parser") || l.includes("demo session"))).toBe(false);
  });
  it("최대 줄 수", () => {
    expect(agentPreview(screen("claude-idle"), 2).length).toBeLessThanOrEqual(2);
  });
});
