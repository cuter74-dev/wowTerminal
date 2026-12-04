// SSH 탭의 tmux 세션 기억 시험 (#202). 실제 App을 띄우고 복원 스냅샷의 SSH 탭 두 개로 본다.
//  - 탭 A: 데몬에 살아 있던 세션에 다시 붙었다 → 기억하던 tmux 이름을 잃지 않는다(전에는 지워져,
//    그 뒤 연결이 끊기면 재접속 때 tmux로 돌아가지 않았다).
//  - 탭 B: 새로 접속했다 → 사용자가 직접 붙인 tmux를 화면 상태줄로 알아채 기억하고, 분리하면 잊는다.
// 기억한 이름은 복원 스냅샷(wowterminal.session.v1)의 tmux 칸으로 확인한다 — 재접속(#96)과 재시작(#90)
// 모두 이 값으로 다시 붙는다.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const anyApi = (extra: Record<string, unknown> = {}) =>
  new Proxy(extra, { get: (t, k) => (k in t ? t[k as string] : async () => () => {}) });
vi.mock("@tauri-apps/plugin-notification", () => ({
  isPermissionGranted: async () => true,
  requestPermission: async () => "granted",
  sendNotification: () => {},
}));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => anyApi({ label: "main" }) }));
vi.mock("@tauri-apps/api/webview", () => ({ getCurrentWebview: () => anyApi({ label: "main" }) }));
vi.mock("@tauri-apps/api/webviewWindow", () => ({ getAllWebviewWindows: async () => [] }));
vi.mock("@tauri-apps/plugin-fs", () => ({ writeTextFile: async () => {} }));
vi.mock("@tauri-apps/plugin-process", () => ({ exit: async () => {}, relaunch: async () => {} }));
vi.mock("@tauri-apps/plugin-updater", () => ({ check: async () => null }));

import { DEFAULT_SETTINGS } from "./settings";
import { emitEvent, resetTauriMock, setInvokeHandler } from "./test/tauriMock";

let root: Root;
let container: HTMLDivElement;
const writes: { sid: string; text: string }[] = [];
const tmuxQueries: string[] = [];

const b64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));
const out = (sid: string, s: string) =>
  act(async () => emitEvent("ssh:output", { session_id: sid, data_b64: b64(s) }));
const advance = (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms));
const saved = () =>
  (JSON.parse(localStorage.getItem("wowterminal.session.v1") ?? "{}").tabs ?? []) as {
    label: string;
    root: { tmux?: string | null; sid?: string | null };
  }[];

beforeEach(() => {
  resetTauriMock();
  writes.length = 0;
  tmuxQueries.length = 0;
  vi.useFakeTimers();
  setInvokeHandler(async (cmd, args) => {
    const a = (args?.args ?? args ?? {}) as Record<string, unknown>;
    // 탭 A의 세션은 데몬에 살아 있다(같은 id를 돌려준다), 탭 B의 옛 세션은 죽어 새로 접속한다.
    if (cmd === "ssh_connect") return a.attach === "live-a" ? "live-a" : "new-b";
    if (cmd === "pty_spawn") return "local-1";
    if (cmd === "ssh_write") {
      const bin = atob(String(args?.dataB64 ?? ""));
      writes.push({ sid: String(args?.sessionId), text: bin });
      return undefined;
    }
    if (cmd === "ssh_tmux_sessions") {
      tmuxQueries.push(String(args?.sessionId));
      return [
        { name: "movieProject", windows: 1, attached: true },
        { name: "mrs", windows: 1, attached: true },
        { name: "screw", windows: 1, attached: false },
      ];
    }
    if (cmd === "session_history") return "";
    if (/(^|_)list(_|$)/.test(cmd)) return [];
    return undefined;
  });
  localStorage.clear();
  localStorage.setItem("wowterminal-onboarded", "1");
  localStorage.setItem("wowterminal-settings", JSON.stringify(DEFAULT_SETTINGS));
  localStorage.setItem(
    "wowterminal.session.v1",
    JSON.stringify({
      v: 1,
      activeIndex: 0,
      tabs: [
        { label: "mrs · A", root: { k: "l", src: { kind: "ssh", hostId: "h-a" }, tmux: "mrs", sid: "live-a" } },
        { label: "B", root: { k: "l", src: { kind: "ssh", hostId: "h-b" }, tmux: null, sid: "dead-b" } },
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

it("살아 있던 세션의 tmux는 기억하고, 직접 붙인 tmux는 알아챘다가 분리하면 잊는다 (#202)", async () => {
  const { default: App } = await import("./App");
  await act(async () => root.render(<App />));
  await advance(1500);

  // 탭 A: 살아 있던 세션에 다시 붙었다 — tmux attach를 다시 입력하지 않고, 이름은 그대로 남는다.
  await advance(15000);
  expect(saved()[0].root.sid).toBe("live-a");
  expect(saved()[0].root.tmux).toBe("mrs");
  expect(writes.filter((w) => w.sid === "live-a" && /attach/.test(w.text))).toEqual([]);

  // 탭 B: 사용자가 `tmux attach -t movieProject`를 직접 입력해 들어갔다(상태줄 이름은 10칸으로 잘림).
  expect(saved()[1].root.sid).toBe("new-b");
  expect(saved()[1].root.tmux ?? null).toBeNull();
  await out("new-b", "\x1b[?1049h\x1b[H\x1b[2J> claude 입력창\x1b[24;1H[movieProj0:claude*  \"server\" 16:22");
  await advance(1000);
  expect(tmuxQueries).toEqual(["new-b"]);
  await advance(15000);
  expect(saved()[1].root.tmux).toBe("movieProject");
  expect(saved()[1].label).toContain("movieProject");

  // 시계만 바뀐 상태줄은 서버에 다시 묻지 않는다.
  await out("new-b", "\x1b[24;1H[movieProj0:claude*  \"server\" 16:23");
  await advance(1000);
  expect(tmuxQueries).toEqual(["new-b"]);

  // 분리(prefix d) — 대체 화면을 벗어나고 tmux가 남기는 줄을 보면 잊는다.
  await out("new-b", "\x1b[?1049l\r\n[detached (from session movieProject)]\r\nuser@server:~$ ");
  await advance(1000);
  await advance(15000);
  expect(saved()[1].root.tmux ?? null).toBeNull();
  expect(saved()[1].label).not.toContain("movieProject");
});
