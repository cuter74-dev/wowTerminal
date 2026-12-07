// 서버 tmux 에이전트 상태 합치기 (#203). 화면은 실측 기준 화면을 그대로 쓴다.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { dropServerHost, mergeServerScan, serverAgentKey, type RemotePane, type ServerAgent } from "./serverAgents";

const screen = (name: string) =>
  readFileSync(join(__dirname, "test/fixtures/agents", `${name}.txt`), "utf8").split("\n");
const pane = (id: string, lines: string[], session = "mrs"): RemotePane => ({
  pane: id,
  session,
  window: "0.0",
  attached: 0,
  active: true,
  lines,
});
const K = serverAgentKey("h1", "%1");

it("에이전트가 있는 패널만 올리고, 처음 읽을 때는 알리지 않는다", () => {
  const { next, events } = mergeServerScan(new Map(), "h1", [pane("%1", screen("claude-blocked")), pane("%2", ["$ "])], 1000, true);
  expect([...next.keys()]).toEqual([K]);
  expect(next.get(K)).toMatchObject({ agent: "claude", state: "blocked", session: "mrs", since: 1000 });
  expect(events).toEqual([]);
});

it("기다리기 시작하면 알린다", () => {
  const a = mergeServerScan(new Map(), "h1", [pane("%1", screen("claude-working"))], 1000, true).next;
  const b = mergeServerScan(a, "h1", [pane("%1", screen("claude-blocked"))], 2000);
  expect(b.next.get(K)!.state).toBe("blocked");
  expect(b.events).toEqual([{ key: K, kind: "waiting" }]);
});

it("일하는 중 → 쉬는 중은 두 번 연속일 때만 끝남", () => {
  const a = mergeServerScan(new Map(), "h1", [pane("%1", screen("claude-working"))], 1000, true).next;
  const b = mergeServerScan(a, "h1", [pane("%1", screen("claude-idle"))], 2000);
  expect(b.next.get(K)!.state).toBe("working");
  expect(b.events).toEqual([]);
  // 다시 일하면 없던 일
  const b2 = mergeServerScan(b.next, "h1", [pane("%1", screen("claude-working"))], 2500);
  expect(b2.next.get(K)).toMatchObject({ state: "working", since: 1000 });
  expect(b2.next.get(K)!.lower).toBeUndefined();
  const c = mergeServerScan(b.next, "h1", [pane("%1", screen("claude-idle"))], 3000);
  expect(c.next.get(K)).toMatchObject({ state: "idle", unseen: true, since: 3000 });
  expect(c.events).toEqual([{ key: K, kind: "finished" }]);
});

it("에이전트가 사라지면 두 번째에 지운다, 패널이 없어지면 바로", () => {
  const a = mergeServerScan(new Map(), "h1", [pane("%1", screen("claude-idle"))], 1000, true).next;
  const b = mergeServerScan(a, "h1", [pane("%1", ["$ "])], 2000).next;
  expect(b.has(K)).toBe(true);
  expect(mergeServerScan(b, "h1", [pane("%1", ["$ "])], 3000).next.has(K)).toBe(false);
  expect(mergeServerScan(a, "h1", [], 2000).next.has(K)).toBe(false);
});

it("다른 호스트는 그대로, 호스트를 통째로 지우기", () => {
  const a = mergeServerScan(new Map(), "h1", [pane("%1", screen("claude-idle"))], 1000, true).next;
  const b = mergeServerScan(a, "h2", [pane("%1", screen("codex-blocked"))], 1000, true).next;
  expect(b.size).toBe(2);
  const c: Map<string, ServerAgent> = dropServerHost(b, "h1");
  expect([...c.keys()]).toEqual([serverAgentKey("h2", "%1")]);
});
