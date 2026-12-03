// AI 어시스턴트 종량제 토큰 기록 (#200/#201) — 회사 API가 스트림 끝에 알려 준 토큰 수를
// 이 컴퓨터(localStorage)에만 날짜·백엔드별로 더해 둔다. 대화 내용은 적지 않는다.
// 사용량 창이 오늘·이번 달 합계를 보인다.
import { apiProviderOf, ApiProvider } from "./apiProviders";

const KEY = "wt.apiUsage.v1";
/** 이보다 오래된 날은 지운다(이번 달 합계에 넉넉한 길이). */
const KEEP_DAYS = 62;
export const API_USAGE_EVENT = "wt:api-usage";

export type DayEntry = {
  /** 백엔드 표시 이름(기록할 때의 값). */
  name: string;
  provider: ApiProvider | null;
  input: number;
  output: number;
  requests: number;
};
/** { "2026-12-03": { backendId: DayEntry } } */
export type ApiUsageStore = Record<string, Record<string, DayEntry>>;

export function dayKey(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function loadApiUsage(): ApiUsageStore {
  try {
    const raw = localStorage.getItem(KEY);
    const v = raw ? JSON.parse(raw) : {};
    return v && typeof v === "object" ? (v as ApiUsageStore) : {};
  } catch {
    return {};
  }
}

/** 오래된 날 정리 — 순수 함수(시험용). */
export function pruneApiUsage(store: ApiUsageStore, nowMs: number): ApiUsageStore {
  const cutoff = dayKey(nowMs - KEEP_DAYS * 86400_000);
  const out: ApiUsageStore = {};
  for (const [day, v] of Object.entries(store)) if (day >= cutoff) out[day] = v;
  return out;
}

/** 응답 하나의 토큰을 더한다 — 순수 함수(시험용). */
export function addApiUsage(
  store: ApiUsageStore,
  nowMs: number,
  backend: { id: string; displayName: string; apiBase: string },
  usage: { promptTokens: number; completionTokens: number },
): ApiUsageStore {
  const day = dayKey(nowMs);
  const days = { ...pruneApiUsage(store, nowMs) };
  const today = { ...(days[day] ?? {}) };
  const prev = today[backend.id];
  today[backend.id] = {
    name: backend.displayName || backend.id,
    provider: apiProviderOf(backend.apiBase),
    input: (prev?.input ?? 0) + Math.max(0, usage.promptTokens || 0),
    output: (prev?.output ?? 0) + Math.max(0, usage.completionTokens || 0),
    requests: (prev?.requests ?? 0) + 1,
  };
  days[day] = today;
  return days;
}

export function recordApiUsage(
  backend: { id: string; displayName: string; apiBase: string },
  usage: { promptTokens: number; completionTokens: number } | null | undefined,
): void {
  if (!usage) return;
  try {
    const next = addApiUsage(loadApiUsage(), Date.now(), backend, usage);
    localStorage.setItem(KEY, JSON.stringify(next));
    window.dispatchEvent(new Event(API_USAGE_EVENT));
  } catch {
    /* 저장소를 못 쓰면 기록만 건너뛴다 */
  }
}

export type BackendTotals = {
  id: string;
  name: string;
  provider: ApiProvider | null;
  today: { input: number; output: number; requests: number };
  month: { input: number; output: number; requests: number };
};

/** 백엔드별 오늘·이번 달 합계. 이번 달에 쓴 적 없는 백엔드는 빠진다. */
export function summarizeApiUsage(store: ApiUsageStore, nowMs: number): BackendTotals[] {
  const today = dayKey(nowMs);
  const month = today.slice(0, 7);
  const map = new Map<string, BackendTotals>();
  for (const day of Object.keys(store).sort()) {
    if (day.slice(0, 7) !== month) continue;
    for (const [id, e] of Object.entries(store[day] ?? {})) {
      let t = map.get(id);
      if (!t) {
        t = {
          id,
          name: e.name,
          provider: e.provider ?? null,
          today: { input: 0, output: 0, requests: 0 },
          month: { input: 0, output: 0, requests: 0 },
        };
        map.set(id, t);
      }
      t.name = e.name || t.name; // 가장 최근 이름
      t.provider = e.provider ?? t.provider;
      t.month.input += e.input;
      t.month.output += e.output;
      t.month.requests += e.requests;
      if (day === today) {
        t.today.input += e.input;
        t.today.output += e.output;
        t.today.requests += e.requests;
      }
    }
  }
  return [...map.values()].sort(
    (a, b) => b.month.input + b.month.output - (a.month.input + a.month.output),
  );
}

/** 12345 → "12.3k", 1234567 → "1.23M". */
export function fmtTokens(n: number): string {
  if (n < 1000) return String(Math.round(n));
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k`;
  return `${(n / 1_000_000).toFixed(2)}M`;
}
