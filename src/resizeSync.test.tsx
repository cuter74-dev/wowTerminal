// 세션 크기 맞춤 시험 (#196). 크기 바꿈 요청이 백엔드에서 순서가 바뀌어 끝나도 세션이 옛(작은) 크기로
// 남지 않는지, 탭이 다시 보이거나 창이 앞에 오면 지금 크기를 다시 보내는지 본다. happy-dom에는 글자
// 크기 측정이 없어 fit 애드온은 목으로 바꿔 "들어갈 크기"를 정한다.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const fitDims = vi.hoisted(() => ({ cols: 80, rows: 24 }));
vi.mock("@xterm/addon-fit", () => ({
  FitAddon: class {
    private t: { resize(c: number, r: number): void } | null = null;
    activate(t: { resize(c: number, r: number): void }) {
      this.t = t;
    }
    dispose() {}
    proposeDimensions() {
      return { ...fitDims };
    }
    fit() {
      this.t?.resize(fitDims.cols, fitDims.rows);
    }
  },
}));

import { Terminal } from "./components/Terminal";
import { DEFAULT_SETTINGS } from "./settings";
import { getTerminal } from "./terminalRegistry";
import { SESSION_ID, invokeLog, resetTauriMock, setInvokeHandler } from "./test/tauriMock";

const advance = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

const proto = HTMLElement.prototype;
const saved = {
  w: Object.getOwnPropertyDescriptor(proto, "clientWidth"),
  h: Object.getOwnPropertyDescriptor(proto, "clientHeight"),
};
const setVisible = (on: boolean) => {
  Object.defineProperty(proto, "clientWidth", { configurable: true, get: () => (on ? 900 : 0) });
  Object.defineProperty(proto, "clientHeight", { configurable: true, get: () => (on ? 700 : 0) });
};

let root: Root;
let container: HTMLDivElement;
/** 백엔드가 크기 바꿈을 "적용한" 순서. 작은 크기 요청은 늦게 끝나게 해 순서 뒤바뀜을 만든다. */
let applied: string[] = [];
let sent: string[] = [];

beforeEach(() => {
  resetTauriMock();
  applied = [];
  sent = [];
  fitDims.cols = 80;
  fitDims.rows = 24;
  vi.useFakeTimers();
  setInvokeHandler(async (cmd, args) => {
    invokeLog.push(cmd);
    if (cmd === "pty_spawn") return SESSION_ID;
    if (cmd === "pty_resize") {
      const size = `${args?.cols}x${args?.rows}`;
      sent.push(size);
      if (Number(args?.cols) < 100) await new Promise((r) => setTimeout(r, 50));
      applied.push(size);
    }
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
  for (const [k, d] of [["clientWidth", saved.w], ["clientHeight", saved.h]] as const) {
    if (d) Object.defineProperty(proto, k, d);
    else delete (proto as unknown as Record<string, unknown>)[k];
  }
  vi.useRealTimers();
});

async function mount(paneId: string) {
  await act(async () => {
    root.render(<Terminal source={{ kind: "local" }} paneId={paneId} termSettings={DEFAULT_SETTINGS.terminal} />);
  });
  for (let i = 0; i < 50 && !invokeLog.includes("pty_spawn"); i++) await advance(10);
  await advance(400);
}

it("작은 크기 요청이 늦게 끝나도 마지막에 적용되는 크기는 지금 크기", async () => {
  setVisible(true);
  await mount("resize-order");
  applied = [];
  // 창이 잠깐 작아졌다가(예: 시작할 때 기본 창 크기) 곧 커진다.
  fitDims.cols = 60;
  fitDims.rows = 20;
  getTerminal("resize-order")!.fit();
  fitDims.cols = 194;
  fitDims.rows = 58;
  getTerminal("resize-order")!.fit();
  await advance(300);
  expect(applied[applied.length - 1]).toBe("194x58");
});

it("탭이 다시 보이거나 창이 앞에 오면 지금 크기를 한 번 다시 보낸다", async () => {
  setVisible(true);
  fitDims.cols = 194;
  fitDims.rows = 58;
  await mount("resize-sync");
  sent = [];
  // 크기는 그대로인데(xterm은 다시 맞출 것이 없음) 세션 쪽이 어긋났을 수 있다 — 다시 보낸다.
  getTerminal("resize-sync")!.fit();
  await advance(100);
  expect(sent).toEqual(["194x58"]);
  sent = [];
  await act(async () => window.dispatchEvent(new Event("focus")));
  await advance(100);
  expect(sent).toEqual(["194x58"]);
});

it("숨은 탭은 창이 앞에 와도 보내지 않는다", async () => {
  setVisible(false);
  await mount("resize-hidden");
  sent = [];
  await act(async () => window.dispatchEvent(new Event("focus")));
  await advance(100);
  expect(sent).toEqual([]);
});
