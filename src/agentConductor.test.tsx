// 에이전트 지휘판 App 수준 시험 (#203). 실제 App을 띄우고:
//  - 서버 tmux 패널을 읽어(agent_host_scan) 탭이 보여 주지 않는 에이전트만 목록에 올린다
//    (탭 A가 붙은 tmux 세션 "mrs"의 지금 패널은 탭 행이 있으니 뺀다).
//  - 서버 행의 선택지를 누르면 그 패널에 숫자 키를, 지시는 글을 보낸다(agent_host_send).
//  - 서버 행을 누르면 그 세션에 붙는 새 탭을 연다.
//  - 띄우기 창에서 서버·로컬 작업을 띄운다.
//  - 처음 읽은 뒤에 기다리기 시작한 서버 에이전트는 데스크톱 알림.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const notes: { title: string; body: string }[] = [];
const anyApi = (extra: Record<string, unknown> = {}) =>
  new Proxy(extra, { get: (t, k) => (k in t ? t[k as string] : async () => () => {}) });
vi.mock("@tauri-apps/plugin-notification", () => ({
  isPermissionGranted: async () => true,
  requestPermission: async () => "granted",
  sendNotification: (n: { title: string; body: string }) => notes.push(n),
}));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => anyApi({ label: "main" }) }));
vi.mock("@tauri-apps/api/webview", () => ({ getCurrentWebview: () => anyApi({ label: "main" }) }));
vi.mock("@tauri-apps/api/webviewWindow", () => ({ getAllWebviewWindows: async () => [] }));
vi.mock("@tauri-apps/plugin-fs", () => ({ writeTextFile: async () => {} }));
vi.mock("@tauri-apps/plugin-process", () => ({ exit: async () => {}, relaunch: async () => {} }));
vi.mock("@tauri-apps/plugin-updater", () => ({ check: async () => null }));
vi.mock("@tauri-apps/plugin-os", () => ({ platform: () => "macos" }));

import { DEFAULT_SETTINGS } from "./settings";
import { resetTauriMock, setInvokeHandler } from "./test/tauriMock";

const screen = (name: string) =>
  readFileSync(join(__dirname, "test/fixtures/agents", `${name}.txt`), "utf8").split("\n");

let root: Root;
let container: HTMLDivElement;
const calls: { cmd: string; args: Record<string, unknown> }[] = [];
const writes: { sid: string; text: string }[] = [];
let apiScreen = screen("claude-idle");
let sshSeq = 0;

const advance = (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms));
const decode = (b64: string) => new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
const rows = () => [...container.querySelectorAll<HTMLElement>("[data-testid=agent-panel] [role=listitem]")];
const rowOf = (text: string) => rows().find((r) => r.textContent!.includes(text));
const type = (el: HTMLInputElement | HTMLTextAreaElement, v: string) => {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, v);
  el.dispatchEvent(new Event("input", { bubbles: true }));
};
const choose = (el: HTMLSelectElement, v: string) => {
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(el, v);
  el.dispatchEvent(new Event("change", { bubbles: true }));
};
const called = (cmd: string) => calls.filter((c) => c.cmd === cmd).map((c) => c.args);

beforeEach(() => {
  resetTauriMock();
  calls.length = 0;
  writes.length = 0;
  notes.length = 0;
  sshSeq = 0;
  apiScreen = screen("claude-idle");
  vi.useFakeTimers();
  setInvokeHandler(async (cmd, args) => {
    const a = (args ?? {}) as Record<string, unknown>;
    calls.push({ cmd, args: a });
    if (cmd === "ssh_list_hosts")
      return [
        { id: "h-a", name: "devbox", host: "10.0.0.5", port: 22, user: "u", auth: { type: "agent" }, tags: [] },
        { id: "h-j", name: "inner", host: "10.0.0.9", port: 22, user: "u", auth: { type: "agent" }, tags: [], proxy_jump: "h-a" },
      ];
    if (cmd === "ssh_connect") {
      const inner = (a.args ?? a) as Record<string, unknown>;
      return inner.attach === "live-a" ? "live-a" : `ssh-${++sshSeq}`;
    }
    if (cmd === "pty_spawn") return `pty-${calls.filter((c) => c.cmd === "pty_spawn").length}`;
    if (cmd === "ssh_write" || cmd === "pty_write") {
      writes.push({ sid: String(a.sessionId), text: decode(String(a.dataB64 ?? "")) });
      return undefined;
    }
    if (cmd === "agent_host_scan") {
      return [
        // 탭 A가 붙은 세션의 지금 패널 — 탭 행이 이미 있으니 서버 행에서 뺀다.
        { pane: "%1", session: "mrs", window: "0.0", attached: 1, active: true, lines: screen("claude-idle") },
        { pane: "%2", session: "work", window: "0.0", attached: 0, active: true, lines: screen("codex-blocked") },
        { pane: "%3", session: "shell", window: "0.0", attached: 0, active: true, lines: ["$ "] },
        { pane: "%4", session: "api", window: "1.0", attached: 0, active: true, lines: apiScreen },
      ];
    }
    if (cmd === "ssh_tmux_sessions") return [];
    if (cmd === "session_history") return "";
    if (/(^|_)list(_|$)/.test(cmd)) return [];
    return undefined;
  });
  localStorage.clear();
  localStorage.setItem("wowterminal-onboarded", "1");
  localStorage.setItem("wowterminal-settings", JSON.stringify(DEFAULT_SETTINGS));
  localStorage.setItem("wowterminal.leftPanel", "agents");
  localStorage.setItem(
    "wowterminal.session.v1",
    JSON.stringify({
      v: 1,
      activeIndex: 0,
      tabs: [
        { label: "mrs · devbox", root: { k: "l", src: { kind: "ssh", hostId: "h-a" }, tmux: "mrs", sid: "live-a" } },
        { label: "inner", root: { k: "l", src: { kind: "ssh", hostId: "h-j" }, tmux: null, sid: null } },
      ],
    }),
  );
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  setInvokeHandler(null);
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("서버 tmux 에이전트를 보이고, 답하고, 지시하고, 붙고, 띄운다 (#203)", async () => {
  const { default: App } = await import("./App");
  await act(async () => root.render(<App />));
  await advance(3000);
  // 첫 읽기는 탭 A가 다시 붙기 전에 끝났을 수 있다 — 다음 읽기에서 탭이 보여 주는 패널이 빠진다.
  await advance(5000);

  // 서버 읽기: 점프 호스트는 읽지 않고 "읽지 못한 서버"로 알린다.
  expect(new Set(called("agent_host_scan").map((a) => a.hostId))).toEqual(new Set(["h-a"]));
  expect(container.textContent).toContain("inner");
  // 탭이 보여 주는 mrs는 빼고, 에이전트 없는 shell도 없다.
  expect(rowOf("mrs")).toBeUndefined();
  expect(rowOf("shell")).toBeUndefined();
  const work = rowOf("work · devbox")!;
  expect(work.dataset.agentState).toBe("blocked");
  expect(rowOf("api:1.0 · devbox")!.dataset.agentState).toBe("idle");

  // 선택지 → 그 패널에 숫자 키
  const opts = [...work.querySelectorAll<HTMLButtonElement>("[data-testid=agent-option]")];
  expect(opts[0].textContent).toBe("1. Yes, proceed (y)");
  await act(async () => opts[0].click());
  expect(called("agent_host_send")).toEqual([{ hostId: "h-a", pane: "%2", keys: ["1"], text: null }]);

  // 지시 → 그 패널에 글
  const api = rowOf("api:1.0")!;
  await act(async () => api.querySelector<HTMLButtonElement>("[data-testid=agent-expand]")!.click());
  const input = rowOf("api:1.0")!.querySelector<HTMLInputElement>("[data-testid=agent-detail] input")!;
  await act(async () => type(input, "run the tests"));
  await act(async () => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  expect(called("agent_host_send")[1]).toEqual({ hostId: "h-a", pane: "%4", keys: null, text: "run the tests" });

  // 처음 읽은 뒤 기다리기 시작하면 알린다.
  apiScreen = screen("claude-blocked");
  await advance(6000);
  expect(rowOf("api:1.0")!.dataset.agentState).toBe("blocked");
  expect(notes).toContainEqual({ title: "api · devbox", body: expect.stringContaining("Claude") });
  expect(notes.some((n) => n.title.startsWith("work"))).toBe(false);

  // 서버 행 누르기 → 그 패널을 앞으로, 새 탭으로 그 세션에 붙는다.
  await act(async () => rowOf("api:1.0")!.querySelector<HTMLButtonElement>("[data-testid=agent-jump]")!.click());
  expect(called("agent_host_focus")).toEqual([{ hostId: "h-a", pane: "%4" }]);
  await advance(3000);
  const attach = writes.find((w) => w.text.includes("tmux attach-session -t 'api'"));
  expect(attach).toBeDefined();
  expect(container.textContent).toContain("api · devbox");

  // 띄우기: 서버(지금 탭의 호스트)와 로컬 작업 두 개
  await act(async () => container.querySelector<HTMLButtonElement>("[data-testid=agent-launch]")!.click());
  const modal = container.querySelector<HTMLElement>("[data-testid=agent-launch-modal]")!;
  expect((modal.querySelector("[data-testid=launch-where]") as HTMLSelectElement).value).toBe("h-a");
  await act(async () => type(modal.querySelector("[data-testid=launch-folder]")!, "~/work"));
  await act(async () => type(modal.querySelector("[data-testid=launch-task]")!, "fix the login bug"));
  await act(async () => modal.querySelector<HTMLButtonElement>("[data-testid=launch-add]")!.click());
  const tasks = modal.querySelectorAll("[data-testid=agent-launch-task]");
  await act(async () => choose(tasks[1].querySelector("[data-testid=launch-where]")!, "local"));
  await act(async () => choose(tasks[1].querySelector("[data-testid=launch-agent]")!, "codex"));
  await act(async () => type(tasks[1].querySelector("[data-testid=launch-task]")!, "write docs"));
  expect(modal.querySelector("[data-testid=launch-go]")!.textContent).toBe("Launch 2");
  await act(async () => modal.querySelector<HTMLButtonElement>("[data-testid=launch-go]")!.click());
  await advance(3000);
  expect(container.querySelector("[data-testid=agent-launch-modal]")).toBeNull();

  // 서버: 이미 있는 세션(mrs·work·shell·api)과 겹치지 않는 "work-2"로 새 tmux 세션
  const sshLaunch = writes.find((w) => w.text.startsWith("sh -c "))!;
  expect(sshLaunch).toBeDefined();
  expect(sshLaunch.text).toContain("n=work-2;");
  expect(sshLaunch.text).toContain("tmux new-session -d -s");
  expect(sshLaunch.text).toContain("claude");
  expect(sshLaunch.text).toContain("fix the login bug");
  // 로컬: 새 셸에 폴더로 가서 띄우는 줄(두 번째 이름은 같은 묶음의 work-2와 겹치지 않게 work-3)
  const local = writes.find((w) => w.sid.startsWith("pty-") && w.text.includes("codex"))!;
  expect(local.text).toBe(`cd "$HOME"/'work' && codex 'write docs'\r`);
  expect(container.textContent).toContain("Codex · work");
});
