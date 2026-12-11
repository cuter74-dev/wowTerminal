// 로그아웃 뒤 새로 연 세션 안내 (#205). 실제 <Terminal>을 happy-dom에 띄워(Tauri만 목) 복원 탭이
// 옛 세션에 다시 붙지 못했을 때, 그 까닭이 로그아웃 전에 뜬 데몬을 정리한 것이면 한 줄 알리는지 본다.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Terminal } from "./components/Terminal";
import { DEFAULT_SETTINGS } from "./settings";
import { getTerminal } from "./terminalRegistry";
import { invokeLog, resetTauriMock, setInvokeHandler } from "./test/tauriMock";

const advance = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

let root: Root;
let container: HTMLDivElement;
let replaced = true;
let spawnId = "fresh-session";

beforeEach(() => {
  resetTauriMock();
  replaced = true;
  spawnId = "fresh-session";
  localStorage.clear();
  vi.useFakeTimers();
  setInvokeHandler(async (cmd) => {
    invokeLog.push(cmd);
    if (cmd === "pty_spawn") return spawnId;
    if (cmd === "daemon_replaced_stale") return replaced;
    if (cmd === "session_history") return "";
    return undefined;
  });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  setInvokeHandler(null);
  vi.useRealTimers();
});

async function mount(paneId: string, restoreSessionId?: string) {
  await act(async () => {
    root.render(
      <Terminal source={{ kind: "local" }} paneId={paneId} termSettings={DEFAULT_SETTINGS.terminal} restoreSessionId={restoreSessionId} />,
    );
  });
  for (let i = 0; i < 50 && !invokeLog.includes("pty_spawn"); i++) await advance(10);
  await advance(300);
  return (getTerminal(paneId)?.getScreen?.() ?? []).join("\n");
}

const NOTICE = /logged out|로그아웃/;

it("옛 로그인의 데몬을 새로 띄워 다시 붙지 못한 복원 탭은 까닭을 한 줄 알린다", async () => {
  const screen = await mount("stale-1", "old-session");
  expect(invokeLog).toContain("daemon_replaced_stale");
  expect(screen).toMatch(NOTICE);
});

it("다시 붙었거나, 데몬을 새로 띄운 것이 아니거나, 복원 탭이 아니면 알리지 않는다", async () => {
  spawnId = "old-session"; // 살아 있던 세션에 다시 붙음
  expect(await mount("stale-2", "old-session")).not.toMatch(NOTICE);
  await act(async () => root.unmount());
  root = createRoot(container);
  spawnId = "fresh-session";
  replaced = false; // 다른 까닭(세션이 끝나 있었음 등)
  expect(await mount("stale-3", "old-session")).not.toMatch(NOTICE);
  await act(async () => root.unmount());
  root = createRoot(container);
  replaced = true;
  expect(await mount("stale-4")).not.toMatch(NOTICE); // 새 탭
});
