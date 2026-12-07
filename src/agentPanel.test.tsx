// 왼쪽 패널 에이전트 목록 시험 (#187). 기다리는 것이 맨 위에 오고, 누르면 그 탭·창으로 가고,
// 없으면 안내를 보이는지, 칸 이름 옆에 수와 기다림 점이 붙는지 본다.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AgentPanel, sortAgentRows, type AgentRow } from "./components/AgentPanel";
import { LeftPanel } from "./components/LeftPanel";

let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

const now = Date.now();
const row = (p: Partial<AgentRow> & Pick<AgentRow, "paneId" | "state">): AgentRow => ({
  agent: "claude",
  since: now - 5 * 60_000,
  unseen: false,
  tabId: `tab-${p.paneId}`,
  tabLabel: `tab ${p.paneId}`,
  hostLabel: null,
  active: false,
  ...p,
});

it("기다림 → 끝남 → 일하는 중 → 쉬는 중 순서, 같은 상태는 오래된 것 먼저", () => {
  const rows = [
    row({ paneId: "idle", state: "idle" }),
    row({ paneId: "work", state: "working" }),
    row({ paneId: "done", state: "idle", unseen: true }),
    row({ paneId: "wait-new", state: "blocked", since: now - 60_000 }),
    row({ paneId: "wait-old", state: "blocked", since: now - 600_000 }),
  ];
  expect(sortAgentRows(rows).map((r) => r.paneId)).toEqual(["wait-old", "wait-new", "done", "work", "idle"]);
});

it("행을 누르면 그 탭·창으로 간다", async () => {
  const onJump = vi.fn();
  const rows = [
    row({ paneId: "p1", state: "working", agent: "codex", hostLabel: "web-01" }),
    row({ paneId: "p2", state: "blocked" }),
  ];
  await act(async () => root.render(<AgentPanel rows={rows} onJump={onJump} />));
  const items = [...container.querySelectorAll<HTMLElement>("[role=listitem]")];
  expect(items.map((b) => b.dataset.agentState)).toEqual(["blocked", "working"]);
  expect(items[1].textContent).toContain("Codex");
  expect(items[1].textContent).toContain("web-01");
  expect(items[1].textContent).toContain("5m");
  await act(async () => items[1].querySelector<HTMLButtonElement>("[data-testid=agent-jump]")!.click());
  expect(onJump).toHaveBeenCalledWith(expect.objectContaining({ tabId: "tab-p1", paneId: "p1" }));
});

it("에이전트가 없으면 안내를 보인다", async () => {
  await act(async () => root.render(<AgentPanel rows={[]} onJump={() => {}} />));
  expect(container.querySelector("[data-testid=agent-panel-empty]")).not.toBeNull();
  expect(container.querySelector("[role=listitem]")).toBeNull();
});

it("칸 이름 옆에 에이전트 수, 기다리는 게 있으면 노란 점", async () => {
  const render = (count: number, waiting: number) =>
    act(async () =>
      root.render(
        <LeftPanel mode="servers" onMode={() => {}} servers={null} files={null} agents={null} agentCount={count} agentWaiting={waiting} />,
      ),
    );
  await render(3, 0);
  const tab = () => [...container.querySelectorAll("[role=tab]")][2];
  expect(tab().textContent).toBe("Agents3");
  expect(container.querySelector("[data-testid=agents-waiting-dot]")).toBeNull();
  await render(3, 1);
  expect(container.querySelector("[data-testid=agents-waiting-dot]")).not.toBeNull();
});

// ---- 에이전트 지휘판 (#203) ----
const screen = (name: string) =>
  readFileSync(join(__dirname, "test/fixtures/agents", `${name}.txt`), "utf8").split("\n");
const type = (el: HTMLInputElement, v: string) => {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  set.call(el, v);
  el.dispatchEvent(new Event("input", { bubbles: true }));
};

it("답을 기다리는 행은 질문과 선택지를 보이고, 누르면 그 선택지로 답한다", async () => {
  const onAnswer = vi.fn();
  const rows = [row({ paneId: "p1", state: "blocked" }), row({ paneId: "p2", state: "working" })];
  await act(async () =>
    root.render(<AgentPanel rows={rows} onJump={() => {}} screenOf={(r) => (r.paneId === "p1" ? screen("claude-blocked") : [])} onAnswer={onAnswer} onSend={() => ({ sent: 0, skipped: 0 })} />),
  );
  const opts = [...container.querySelectorAll<HTMLButtonElement>("[data-testid=agent-option]")];
  expect(opts.map((b) => b.textContent)).toEqual([
    "1. Yes",
    "2. Yes, and always allow access to ~/project from this project",
    "3. Yes, and switch to auto mode · auto mode handles these prompts for you",
    "4. No",
  ]);
  expect(container.querySelector("[data-testid=agent-menu]")!.textContent).toContain("Do you want to proceed?");
  await act(async () => opts[3].click());
  expect(onAnswer).toHaveBeenCalledTimes(1);
  const [r, menu, i] = onAnswer.mock.calls[0];
  expect(r.paneId).toBe("p1");
  expect(menu.options[i].label).toBe("No");
});

it("펼치면 화면 끝과 지시 입력란 — Enter로 그 에이전트에 보낸다", async () => {
  const onSend = vi.fn(() => ({ sent: 1, skipped: 0 }));
  const rows = [row({ paneId: "p1", state: "idle" })];
  await act(async () => root.render(<AgentPanel rows={rows} onJump={() => {}} screenOf={() => screen("claude-working")} onSend={onSend} />));
  expect(container.querySelector("[data-testid=agent-detail]")).toBeNull();
  await act(async () => container.querySelector<HTMLButtonElement>("[data-testid=agent-expand]")!.click());
  expect(container.querySelector("[data-testid=agent-detail] pre")!.textContent).toContain("Zigzagging");
  const input = container.querySelector<HTMLInputElement>("[data-testid=agent-detail] input")!;
  await act(async () => type(input, "run the tests"));
  await act(async () => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  expect(onSend).toHaveBeenCalledWith([expect.objectContaining({ paneId: "p1" })], "run the tests");
  expect(container.querySelector("[data-testid=agent-note]")!.textContent).toBe("Sent to 1");
});

it("여러 행을 골라 한 지시를 함께 보낸다", async () => {
  const onSend = vi.fn(() => ({ sent: 1, skipped: 1 }));
  const rows = [row({ paneId: "p1", state: "blocked" }), row({ paneId: "p2", state: "idle" }), row({ paneId: "p3", state: "working" })];
  await act(async () => root.render(<AgentPanel rows={rows} onJump={() => {}} screenOf={() => []} onSend={onSend} />));
  expect(container.querySelector("[data-testid=agent-compose]")).toBeNull();
  const picks = [...container.querySelectorAll<HTMLInputElement>("[data-testid=agent-pick]")];
  // 보이는 순서: 기다림(p1) → 일하는 중(p3) → 쉬는 중(p2)
  await act(async () => picks[0].click());
  await act(async () => picks[1].click());
  const compose = container.querySelector("[data-testid=agent-compose]")!;
  expect(compose.textContent).toContain("2 selected");
  const input = compose.querySelector<HTMLInputElement>("input")!;
  await act(async () => type(input, "status?"));
  const buttons = compose.querySelectorAll<HTMLButtonElement>("button");
  await act(async () => buttons[buttons.length - 1].click());
  expect(onSend).toHaveBeenCalledWith(
    [expect.objectContaining({ paneId: "p1" }), expect.objectContaining({ paneId: "p3" })],
    "status?",
  );
  expect(container.querySelector("[data-testid=agent-note]")!.textContent).toBe("Sent to 1 · skipped 1 waiting for an answer");
});

it("서버 tmux 행 표시, 띄우기 단추, 서버 읽기 켜고 끄기", async () => {
  const onLaunch = vi.fn();
  const onScan = vi.fn();
  const rows = [
    row({ paneId: "srv:h1:%3", key: "srv:h1:%3", state: "idle", tabId: "", tabLabel: "mrs", hostLabel: "devbox", server: { hostId: "h1", pane: "%3", session: "mrs", window: "0.0", lines: [] } }),
  ];
  await act(async () =>
    root.render(<AgentPanel rows={rows} onJump={() => {}} onSend={() => ({ sent: 0, skipped: 0 })} onLaunch={onLaunch} scanServers onScanServers={onScan} scanFailed={["jumpbox"]} />),
  );
  const item = container.querySelector<HTMLElement>("[role=listitem]")!;
  expect(item.dataset.agentKey).toBe("srv:h1:%3");
  expect(item.textContent).toContain("tmux");
  expect(item.textContent).toContain("mrs · devbox");
  expect(container.textContent).toContain("jumpbox");
  await act(async () => container.querySelector<HTMLButtonElement>("[data-testid=agent-launch]")!.click());
  expect(onLaunch).toHaveBeenCalled();
  await act(async () => container.querySelector<HTMLInputElement>("[data-testid=agent-scan-servers]")!.click());
  expect(onScan).toHaveBeenCalledWith(false);
});
