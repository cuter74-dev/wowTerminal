// 하단 AI 사용량 표시줄 시험 (#181). 백엔드 응답(실측 모양)을 그대로 그리는지, 로그인된 곳이
// 없거나 꺼져 있으면 줄을 그리지 않는지 본다.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { UsageBar, meterColor, usageColor, windowLabel, type ProviderUsage } from "./components/UsageBar";
import { invokeLog, resetTauriMock, setInvokeHandler } from "./test/tauriMock";

let root: Root;
let container: HTMLDivElement;
let reply: ProviderUsage[] = [];

beforeEach(() => {
  resetTauriMock();
  setInvokeHandler(async (cmd) => {
    invokeLog.push(cmd);
    return cmd === "ai_usage" ? reply : undefined;
  });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  setInvokeHandler(null);
});

async function render(enabled: boolean) {
  await act(async () => root.render(<UsageBar enabled={enabled} />));
  await act(async () => {});
}

it("로그인된 회사의 사용률을 보여 준다", async () => {
  reply = [
    { provider: "claude", status: "ok", plan: "max", error: null, windows: [
      { name: null, usedPercent: 29, windowMinutes: 10080, resetsAtMs: 1794459600000 },
    ] },
    { provider: "codex", status: "ok", plan: "plus", error: null, windows: [
      { name: null, usedPercent: 0, windowMinutes: 300, resetsAtMs: 1794397141000 },
      { name: null, usedPercent: 91, windowMinutes: 10080, resetsAtMs: 1794467004000 },
    ] },
    { provider: "gemini", status: "expired", plan: null, windows: [], error: "login expired" },
  ];
  await render(true);
  const bar = container.querySelector('[data-testid="usage-bar"]');
  expect(bar?.textContent).toContain("Claude7d29%");
  expect(bar?.textContent).toContain("Codex5h0%7d91%");
  expect(bar?.textContent).toContain("Gemini —");
  const hot = Array.from(bar!.querySelectorAll("b")).find((b) => b.textContent === "91%") as HTMLElement;
  expect(hot.style.color).toMatch(/#f85149|rgb\(248, 81, 73\)/);
  // 막대 게이지(#184): 한도마다 하나, 사용률만큼 차고 단계 색을 쓴다.
  const meters = Array.from(bar!.querySelectorAll<HTMLElement>('[role="meter"]'));
  expect(meters.map((m) => m.getAttribute("aria-valuenow"))).toEqual(["29", "0", "91"]);
  const fill = (m: HTMLElement) => m.querySelector<HTMLElement>("[data-fill]")!.style;
  expect(fill(meters[0]).width).toBe("29%");
  expect(fill(meters[1]).width).toBe("0%");
  expect(fill(meters[2]).background).toMatch(/#f85149|rgb\(248, 81, 73\)/);
  // 막대는 회사 대표색(#185) — Claude 29%는 주황.
  expect(fill(meters[0]).background).toMatch(/#d97757|rgb\(217, 119, 87\)/);
});

it("로그인된 곳이 없으면 줄을 그리지 않고, 꺼져 있으면 묻지도 않는다", async () => {
  reply = [];
  await render(true);
  expect(container.querySelector('[data-testid="usage-bar"]')).toBeNull();
  invokeLog.length = 0;
  await render(false);
  expect(invokeLog).not.toContain("ai_usage");
});

it("창 이름과 색", () => {
  const t = { fiveHour: "5h", week: "7d" };
  expect(windowLabel({ name: null, usedPercent: 1, windowMinutes: 300, resetsAtMs: null }, t)).toBe("5h");
  expect(windowLabel({ name: "2.5 Pro", usedPercent: 1, windowMinutes: null, resetsAtMs: null }, t)).toBe("2.5 Pro");
  expect(usageColor(10)).toBe("#c9d1d9");
  expect(meterColor(10, "#d97757")).toBe("#d97757");
  expect(meterColor(90, "#d97757")).toBe("#f85149");
  expect(usageColor(70)).toBe("#e3b341");
  expect(usageColor(90)).toBe("#f85149");
});

// ---------------------------------------------------------------- 자세한 사용량 창 (#200)
import { addSnapshot, fmtDuration, paceOf, sparkPoints, sparkSpanMs, historyKey } from "./usageInsights";
import { addApiUsage, dayKey, fmtTokens, pruneApiUsage, summarizeApiUsage } from "./apiUsage";

const U = { d: "d", h: "h", m: "m" };

it("표시줄을 누르면 자세한 창이 열리고 Esc로 닫힌다", async () => {
  localStorage.clear();
  const now = Date.now();
  reply = [
    { provider: "claude", status: "ok", plan: "max", error: null, windows: [
      // 주간 창: 2일 지남(5일 남음), 26% → 이 속도면 초기화 때 약 91%.
      { name: null, usedPercent: 26, windowMinutes: 10080, resetsAtMs: now + 5 * 1440 * 60_000 },
    ] },
    { provider: "codex", status: "ok", plan: "plus", error: null, windows: [
      // 5시간 창: 4시간 지남, 90% → 이 속도면 다 씀.
      { name: null, usedPercent: 90, windowMinutes: 300, resetsAtMs: now + 60 * 60_000 },
    ] },
    { provider: "gemini", status: "expired", plan: null, windows: [], error: "login expired" },
  ];
  await render(true);
  expect(document.querySelector('[data-testid="usage-panel"]')).toBeNull();
  const bar = container.querySelector<HTMLElement>('[data-testid="usage-bar"]')!;
  await act(async () => bar.click());
  const panel = document.querySelector<HTMLElement>('[data-testid="usage-panel"]')!;
  expect(panel).not.toBeNull();
  const claude = panel.querySelector('[data-testid="usage-provider-claude"]')!;
  expect(claude.textContent).toContain("Max");
  expect(claude.textContent).toContain("resets in 5d");
  expect(claude.textContent).toContain("at this pace ~91% by reset");
  const codex = panel.querySelector('[data-testid="usage-provider-codex"]')!;
  expect(codex.textContent).toMatch(/runs out in ~\d+m/);
  expect(panel.querySelector('[data-testid="usage-provider-gemini"]')!.textContent).toContain("login expired");
  // 종량제 칸: 아직 안 썼으면 안내만.
  expect(panel.querySelector('[data-testid="usage-api"]')!.textContent).toContain("API key");
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  });
  expect(document.querySelector('[data-testid="usage-panel"]')).toBeNull();
});

it("속도 예상", () => {
  const now = 1_000_000_000_000;
  const week = (used: number, leftMin: number) => ({ name: null, usedPercent: used, windowMinutes: 10080, resetsAtMs: now + leftMin * 60_000 });
  // 2일(2880분) 지나 26% → 26 + 26/2880*7200 = 91
  const ok = paceOf(week(26, 7200), now);
  expect(ok?.kind).toBe("ok");
  expect(Math.round((ok as { projected: number }).projected)).toBe(91);
  // 60%면 210% 예상 → 남은 40%는 40/(60/2880) = 1920분 뒤
  const out = paceOf(week(60, 7200), now);
  expect(out).toEqual({ kind: "out", inMinutes: 1920 });
  expect(paceOf(week(100, 7200), now)).toEqual({ kind: "full" });
  // 창의 10%도 안 지났거나, 안 썼거나, 시각을 모르면 예상하지 않는다.
  expect(paceOf(week(5, 10000), now)).toBeNull();
  expect(paceOf(week(0, 7200), now)).toBeNull();
  expect(paceOf({ name: "Pro", usedPercent: 40, windowMinutes: null, resetsAtMs: now + 1000 }, now)).toBeNull();
  expect(fmtDuration(5 * 1440 + 4 * 60 + 10, U)).toBe("5d 4h");
  expect(fmtDuration(4 * 60 + 59, U)).toBe("4h 59m");
  expect(fmtDuration(0.2, U)).toBe("1m");
  expect(fmtDuration(2 * 1440, U)).toBe("2d");
});

it("7일 기록: 30분에 한 점 꼴, 8일 넘은 점은 지운다", () => {
  const w = { name: null, usedPercent: 10, windowMinutes: 300, resetsAtMs: null };
  const item = (pct: number) => [{ provider: "codex" as const, status: "ok" as const, plan: null, error: null, windows: [{ ...w, usedPercent: pct }] }];
  const k = historyKey("codex", w);
  const t0 = 1_000_000_000_000;
  let h = addSnapshot({}, item(10), t0);
  h = addSnapshot(h, item(11), t0 + 5 * 60_000); // 둘째 점
  h = addSnapshot(h, item(12), t0 + 10 * 60_000); // 앞앞 점이 30분 안 → 마지막 점을 바꿈
  expect(h[k]).toEqual([[t0, 10], [t0 + 10 * 60_000, 12]]);
  h = addSnapshot(h, item(13), t0 + 31 * 60_000); // 30분 넘음 → 새 점
  expect(h[k].length).toBe(3);
  // 실패한 회사는 기록하지 않는다.
  const failed = addSnapshot({}, [{ provider: "claude", status: "error", plan: null, error: "x", windows: [w] }], t0);
  expect(failed).toEqual({});
  // 9일 뒤: 옛 점은 모두 지워지고 새 점만.
  const later = addSnapshot(h, item(20), t0 + 9 * 86400_000);
  expect(later[k]).toEqual([[t0 + 9 * 86400_000, 20]]);
  // 그래프는 점 둘부터.
  expect(sparkPoints(later[k], t0 + 9 * 86400_000, 84, 18)).toBeNull();
  const pts = sparkPoints(h[k], t0 + 31 * 60_000, 84, 18)!;
  expect(pts.split(" ").length).toBe(3);
  // 5시간 창은 최근 24시간, 주간 창은 7일로 그린다.
  expect(sparkSpanMs(300)).toBe(86400_000);
  expect(sparkSpanMs(10080)).toBe(7 * 86400_000);
  expect(sparkSpanMs(null)).toBe(7 * 86400_000);
  expect(sparkPoints(h[k], t0 + 2 * 86400_000, 84, 18, sparkSpanMs(300))).toBeNull();
});

it("종량제 토큰: 날짜·백엔드별로 더하고 이번 달만 센다", () => {
  const b = { id: "claude", displayName: "Claude", apiBase: "https://api.anthropic.com/v1" };
  const day1 = new Date(2026, 11, 1, 10).getTime();
  const day3 = new Date(2026, 11, 3, 10).getTime();
  const lastMonth = new Date(2026, 10, 30, 10).getTime();
  let s = addApiUsage({}, lastMonth, b, { promptTokens: 999, completionTokens: 1 });
  s = addApiUsage(s, day1, b, { promptTokens: 1000, completionTokens: 200 });
  s = addApiUsage(s, day3, b, { promptTokens: 300, completionTokens: 40 });
  s = addApiUsage(s, day3, b, { promptTokens: 700, completionTokens: 60 });
  expect(s[dayKey(day3)].claude).toMatchObject({ provider: "anthropic", input: 1000, output: 100, requests: 2 });
  const [sum] = summarizeApiUsage(s, day3);
  expect(sum.today).toEqual({ input: 1000, output: 100, requests: 2 });
  expect(sum.month).toEqual({ input: 2000, output: 300, requests: 3 });
  // 62일 넘은 날은 지운다.
  expect(Object.keys(pruneApiUsage(s, day3 + 70 * 86400_000))).toEqual([]);
  expect(fmtTokens(950)).toBe("950");
  expect(fmtTokens(12345)).toBe("12k");
  expect(fmtTokens(1234)).toBe("1.2k");
  expect(fmtTokens(2_500_000)).toBe("2.50M");
});

it("종량제만 써도 표시줄이 보이고 창에 오늘 토큰이 나온다", async () => {
  localStorage.clear();
  const b = { id: "gemini", displayName: "Gemini", apiBase: "https://generativelanguage.googleapis.com/v1beta/openai" };
  localStorage.setItem("wt.apiUsage.v1", JSON.stringify(addApiUsage({}, Date.now(), b, { promptTokens: 12000, completionTokens: 345 })));
  reply = [];
  await render(true);
  const bar = container.querySelector<HTMLElement>('[data-testid="usage-bar"]')!;
  expect(bar).not.toBeNull();
  expect(bar.querySelector('[data-testid="usage-bar-api"]')!.textContent).toBe("API12k");
  await act(async () => bar.click());
  const rows = document.querySelectorAll('[data-testid="usage-api-backend"]');
  expect(rows.length).toBe(1);
  expect(rows[0].textContent).toContain("Google Gemini");
  expect(rows[0].textContent).toContain("12k in · 345 out · 1 req");
  // 바깥을 누르면 닫힌다.
  await act(async () => {
    document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
  });
  expect(document.querySelector('[data-testid="usage-panel"]')).toBeNull();
  localStorage.clear();
});
