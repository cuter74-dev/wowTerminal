// 사용량 창(#200)의 계산 — 속도 예상과 7일 기록. 화면 없이 시험할 수 있게 순수 함수로 둔다.
import type { ProviderUsage, UsageWindow } from "./components/UsageBar";

// ---------------------------------------------------------------- 속도 예상

export type Pace =
  /** 이미 다 씀. */
  | { kind: "full" }
  /** 이 속도면 초기화 때 대략 몇 %. */
  | { kind: "ok"; projected: number }
  /** 이 속도면 초기화 전에 다 씀 — 몇 분 뒤. */
  | { kind: "out"; inMinutes: number };

/** 창에서 지난 시간 비율로 초기화 때를 내다본다. 창 길이·초기화 시각을 모르거나, 창의 10%도
 *  안 지났거나(너무 일러 들쭉날쭉), 아직 안 썼으면 null. */
export function paceOf(w: UsageWindow, nowMs: number): Pace | null {
  if (w.usedPercent >= 100) return { kind: "full" };
  if (!w.windowMinutes || !w.resetsAtMs || w.usedPercent <= 0) return null;
  const leftMin = (w.resetsAtMs - nowMs) / 60_000;
  if (leftMin <= 0) return null;
  const elapsed = w.windowMinutes - leftMin;
  if (elapsed < w.windowMinutes * 0.1) return null;
  const rate = w.usedPercent / elapsed; // %/분
  const projected = w.usedPercent + rate * leftMin;
  if (projected <= 100) return { kind: "ok", projected };
  return { kind: "out", inMinutes: (100 - w.usedPercent) / rate };
}

/** 가장 먼저 오는 초기화 시각(지금 뒤만). */
export function nextResetMs(p: ProviderUsage, nowMs: number): number | null {
  let best: number | null = null;
  for (const w of p.windows) {
    if (w.resetsAtMs && w.resetsAtMs > nowMs && (best === null || w.resetsAtMs < best)) best = w.resetsAtMs;
  }
  return best;
}

/** 분 → "5일 4시간" / "4시간 59분" / "12분" — 큰 단위 두 개까지. */
export function fmtDuration(minutes: number, u: { d: string; h: string; m: string }): string {
  const total = Math.max(1, Math.round(minutes));
  const d = Math.floor(total / 1440);
  const h = Math.floor((total % 1440) / 60);
  const m = total % 60;
  if (d > 0) return h > 0 ? `${d}${u.d} ${h}${u.h}` : `${d}${u.d}`;
  if (h > 0) return m > 0 ? `${h}${u.h} ${m}${u.m}` : `${h}${u.h}`;
  return `${m}${u.m}`;
}

// ---------------------------------------------------------------- 7일 기록

const HKEY = "wt.usageHistory.v1";
/** 점 사이 최소 간격 — 5분마다 새로 고쳐도 기록은 30분에 하나 꼴. */
const BUCKET_MS = 30 * 60_000;
/** 7일 그래프 + 하루 여유. */
const KEEP_MS = 8 * 86400_000;
export const HISTORY_SPAN_MS = 7 * 86400_000;

/** { "claude||10080": [[ms, %], …] } — 이 컴퓨터(localStorage)에만 둔다. */
export type UsageHistory = Record<string, [number, number][]>;

export function historyKey(provider: string, w: UsageWindow): string {
  return `${provider}|${w.name ?? ""}|${w.windowMinutes ?? ""}`;
}

/** 새로 받은 사용량을 기록에 더한다 — 순수 함수. 바로 앞 점이 30분 안이면 마지막 점을 바꾸고,
 *  아니면 새 점을 붙인다(마지막 점은 늘 최신 값). 8일 넘은 점은 지운다. */
export function addSnapshot(h: UsageHistory, items: ProviderUsage[], nowMs: number): UsageHistory {
  const out: UsageHistory = {};
  for (const [k, pts] of Object.entries(h)) {
    const kept = pts.filter(([t]) => nowMs - t <= KEEP_MS && t <= nowMs);
    if (kept.length) out[k] = kept;
  }
  for (const p of items) {
    if (p.status !== "ok") continue;
    for (const w of p.windows) {
      const k = historyKey(p.provider, w);
      const pts = out[k] ? [...out[k]] : [];
      const pt: [number, number] = [nowMs, Math.round(w.usedPercent * 10) / 10];
      if (pts.length >= 2 && nowMs - pts[pts.length - 2][0] < BUCKET_MS) pts[pts.length - 1] = pt;
      else pts.push(pt);
      out[k] = pts;
    }
  }
  return out;
}

export function loadHistory(): UsageHistory {
  try {
    const raw = localStorage.getItem(HKEY);
    const v = raw ? JSON.parse(raw) : {};
    return v && typeof v === "object" ? (v as UsageHistory) : {};
  } catch {
    return {};
  }
}

export function saveHistory(h: UsageHistory): void {
  try {
    localStorage.setItem(HKEY, JSON.stringify(h));
  } catch {
    /* 저장소를 못 쓰면 그래프만 못 그린다 */
  }
}

/** 그래프 길이 — 하루 이하 창(5시간 등)은 7일로 그리면 톱니가 빽빽해 최근 24시간만. */
export function sparkSpanMs(windowMinutes: number | null): number {
  return windowMinutes && windowMinutes <= 1440 ? 86400_000 : HISTORY_SPAN_MS;
}

/** 그래프의 SVG 점 목록("x,y x,y …"). 기간 안 점이 둘 미만이면 null. */
export function sparkPoints(
  pts: [number, number][] | undefined,
  nowMs: number,
  width: number,
  height: number,
  spanMs: number = HISTORY_SPAN_MS,
): string | null {
  const from = nowMs - spanMs;
  const inRange = (pts ?? []).filter(([t]) => t >= from && t <= nowMs);
  if (inRange.length < 2) return null;
  return inRange
    .map(([t, pct]) => {
      const x = ((t - from) / spanMs) * width;
      const y = height - (Math.max(0, Math.min(100, pct)) / 100) * (height - 1) - 0.5;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
}
