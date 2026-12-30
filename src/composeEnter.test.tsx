// 한글 조합 중 Enter 시험 (#206) — AI 대화칸·에이전트 지시칸. 표준 순서(Chrome·W3C)에서는 조합을 확정하는
// Enter의 keydown이 isComposing=true(keyCode 229)로 먼저 온다. 그때 보내면 아직 확정 안 된 마지막
// 음절이 빠지고, 비운 칸에 그 음절이 다시 들어간다. 그 Enter로는 보내지 않아야 한다.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AgentPanel, type AgentRow } from "./components/AgentPanel";
import { AIPanel } from "./components/AIPanel";
import { invokeLog, resetTauriMock, setInvokeHandler } from "./test/tauriMock";

let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  resetTauriMock();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  setInvokeHandler(null);
});

const type = (el: HTMLInputElement | HTMLTextAreaElement, v: string) => {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, v);
  el.dispatchEvent(new Event("input", { bubbles: true }));
};

/** 조합을 확정하는 Enter (happy-dom은 isComposing·keyCode 초기값을 무시해 직접 박는다). */
const composingEnter = () => {
  const ev = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
  Object.defineProperty(ev, "isComposing", { get: () => true });
  Object.defineProperty(ev, "keyCode", { get: () => 229 });
  return ev;
};
const plainEnter = () => new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });

it("에이전트 지시칸: 조합 중 Enter로는 보내지 않고, 다음 Enter에 보낸다", async () => {
  const onSend = vi.fn(() => ({ sent: 1, skipped: 0 }));
  const row: AgentRow = {
    paneId: "p1", state: "working", agent: "claude", since: Date.now(), unseen: false,
    tabId: "t1", tabLabel: "work", hostLabel: null, active: false,
  };
  await act(async () => root.render(<AgentPanel rows={[row]} onJump={() => {}} screenOf={() => ["> "]} onSend={onSend} />));
  await act(async () => container.querySelector<HTMLButtonElement>("[data-testid=agent-expand]")!.click());
  const input = container.querySelector<HTMLInputElement>("[data-testid=agent-detail] input")!;
  await act(async () => type(input, "테스트 돌려"));
  await act(async () => input.dispatchEvent(composingEnter()));
  expect(onSend).not.toHaveBeenCalled();
  await act(async () => input.dispatchEvent(plainEnter()));
  expect(onSend).toHaveBeenCalledWith([row], "테스트 돌려");
});

it("AI 대화칸: 조합 중 Enter로는 보내지 않고, 다음 Enter에 보낸다", async () => {
  setInvokeHandler(async (cmd) => {
    invokeLog.push(cmd);
    if (cmd === "ai_list_backend_configs")
      return [{ id: "b1", displayName: "Test", apiBase: "http://127.0.0.1:1", defaultModel: "m", reasoningEffort: null, hasApiKey: false }];
    return null;
  });
  await act(async () =>
    root.render(<AIPanel activeTab={null} focusedSource={null} focusedPaneId={null} paneCount={1} />),
  );
  await act(async () => {});
  const ta = container.querySelector<HTMLTextAreaElement>("textarea")!;
  expect(ta.disabled).toBe(false);
  await act(async () => type(ta, "이 오류 설명해 줘"));
  await act(async () => ta.dispatchEvent(composingEnter()));
  // 보냈다면 칸이 비고 대화에 사용자 글이 뜬다.
  expect(ta.value).toBe("이 오류 설명해 줘");
  await act(async () => ta.dispatchEvent(plainEnter()));
  expect(ta.value).toBe("");
});
