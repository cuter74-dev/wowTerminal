// 서버 tmux 패널의 에이전트 상태 (#203). 앱이 몇 초마다 서버의 모든 tmux 패널 화면을 읽어
// (agent_host_scan) 탭과 같은 화면 규칙(aiActivity.ts)으로 판정한다. 이 파일은 그 결과를 이전
// 상태와 합치는 순수 함수다.
//
// 탭은 출력이 올 때마다 다시 보지만 서버 패널은 몇 초에 한 번만 본다. 도구 호출 사이에 상태 줄이
// 잠깐 사라진 순간을 한 번 잡았다고 "끝남"이 되지 않게, 내려가는 쪽(일하는 중 → 쉬는 중, 에이전트
// → 없음)은 두 번 연속 같을 때만 받아들인다. 올라가는 쪽(→ 일하는 중·기다림)은 바로.
import { scanAgent, type AgentKind, type AgentState } from "./aiActivity";

/** agent_host_scan이 돌려주는 패널 하나(Rust `RemotePane`). */
export type RemotePane = {
  pane: string;
  session: string;
  window: string;
  attached: number;
  active: boolean;
  lines: string[];
};

export type ServerAgent = {
  hostId: string;
  pane: string;
  session: string;
  window: string;
  /** 세션에 붙은 클라이언트가 보는 패널인지. */
  active: boolean;
  agent: AgentKind;
  state: AgentState;
  since: number;
  /** 보지 않는 사이에 일을 마침(목록에서 "끝남"). 누르거나 답하면 지운다. */
  unseen: boolean;
  lines: string[];
  /** 내려가는 변화를 한 번 봤다 — 다음에도 같으면 받아들인다. */
  lower?: "idle" | "gone";
};

export const serverAgentKey = (hostId: string, pane: string) => `srv:${hostId}:${pane}`;

export type ServerAgentEvent = { key: string; kind: "finished" | "waiting" };

/**
 * 한 호스트의 새 읽기 결과를 합친다. 다른 호스트의 항목은 그대로 둔다.
 * `quiet`면(그 호스트를 처음 읽음) 알림 사건을 내지 않는다 — 이미 기다리던 것까지 한꺼번에 알리지 않게.
 */
export function mergeServerScan(
  prev: ReadonlyMap<string, ServerAgent>,
  hostId: string,
  panes: RemotePane[],
  now: number,
  quiet = false,
): { next: Map<string, ServerAgent>; events: ServerAgentEvent[] } {
  const next = new Map<string, ServerAgent>();
  const events: ServerAgentEvent[] = [];
  for (const [k, v] of prev) if (v.hostId !== hostId) next.set(k, v);
  for (const p of panes) {
    const key = serverAgentKey(hostId, p.pane);
    const old = prev.get(key);
    const scan = scanAgent(p.lines);
    const base = { hostId, pane: p.pane, session: p.session, window: p.window, active: p.active, lines: p.lines };
    if (!scan) {
      // 에이전트가 사라졌다 — 한 번 더 확인한다.
      if (old && old.lower !== "gone") next.set(key, { ...old, ...base, agent: old.agent, lower: "gone" });
      continue;
    }
    const finishing = old?.state === "working" && scan.state === "idle" && old.agent === scan.agent;
    if (finishing && old.lower !== "idle") {
      next.set(key, { ...old, ...base, lower: "idle" });
      continue;
    }
    const state = scan.state;
    const unseen = state === "idle" ? (finishing ? true : (old?.unseen ?? false)) : false;
    next.set(key, {
      ...base,
      agent: scan.agent,
      state,
      since: old && old.state === state && old.agent === scan.agent ? old.since : now,
      unseen,
    });
    if (quiet) continue;
    if (finishing) events.push({ key, kind: "finished" });
    else if (state === "blocked" && old?.state !== "blocked") events.push({ key, kind: "waiting" });
  }
  return { next, events };
}

/** 그 호스트의 항목을 모두 지운다(탭이 모두 닫혔거나 읽기를 껐을 때). */
export function dropServerHost(prev: ReadonlyMap<string, ServerAgent>, hostId: string): Map<string, ServerAgent> {
  const next = new Map<string, ServerAgent>();
  for (const [k, v] of prev) if (v.hostId !== hostId) next.set(k, v);
  return next;
}
