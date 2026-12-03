// 자세한 사용량 창 (#200) — 하단 사용량 표시줄을 누르면 위로 뜬다.
// 요금제(Claude·Codex·Gemini)마다 한도 창별 막대·초기화까지 남은 시간·속도 예상·7일 그래프,
// 그리고 AI 어시스턴트가 종량제 API로 쓴 토큰(오늘·이번 달). Esc나 바깥을 누르면 닫힌다.
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { AGENT_COLORS, AGENT_NAMES } from "../aiActivity";
import { API_PROVIDER_NAME, API_USAGE_URL } from "../apiProviders";
import { fmtTokens, type BackendTotals } from "../apiUsage";
import {
  fmtDuration,
  historyKey,
  loadHistory,
  nextResetMs,
  paceOf,
  sparkPoints,
  sparkSpanMs,
  type UsageHistory,
} from "../usageInsights";
import {
  Meter,
  fmtWhen,
  usageColor,
  windowLabel,
  type ProviderUsage,
  type UsageStrings,
  type UsageWindow,
} from "./UsageBar";

/** 각 회사의 요금제 사용량 페이지. Gemini CLI는 따로 보여 주는 곳이 없다. */
const PLAN_USAGE_URL: Partial<Record<ProviderUsage["provider"], string>> = {
  claude: "https://claude.ai/settings/usage",
  codex: "https://chatgpt.com/codex/settings/usage",
};

const SPARK_W = 84;
const SPARK_H = 18;

const linkBtn: React.CSSProperties = {
  background: "none",
  border: "none",
  padding: 0,
  color: "#58a6ff",
  cursor: "pointer",
  fontSize: 11,
  whiteSpace: "nowrap",
};

const dim: React.CSSProperties = { color: "#8b949e" };

function open(url: string) {
  void openUrl(url).catch(() => {});
}

function planName(plan: string | null): string | null {
  if (!plan) return null;
  return plan.charAt(0).toUpperCase() + plan.slice(1);
}

function WindowRow({
  provider,
  w,
  t,
  now,
  hist,
}: {
  provider: ProviderUsage["provider"];
  w: UsageWindow;
  t: UsageStrings;
  now: number;
  hist: UsageHistory;
}) {
  const label = windowLabel(w, t);
  const pct = Math.round(w.usedPercent);
  const pace = paceOf(w, now);
  const span = sparkSpanMs(w.windowMinutes);
  const spark = sparkPoints(hist[historyKey(provider, w)], now, SPARK_W, SPARK_H, span);
  const histLabel = span < 7 * 86400_000 ? t.history24 : t.history;
  const brand = AGENT_COLORS[provider];

  let paceText: string | null = null;
  let paceColor = "#8b949e";
  if (pace?.kind === "full") {
    paceText = t.full;
    paceColor = "#f85149";
  } else if (pace?.kind === "out") {
    paceText = t.paceOut(fmtDuration(pace.inMinutes, t));
    paceColor = "#f85149";
  } else if (pace?.kind === "ok") {
    paceText = t.paceOk(Math.round(pace.projected));
    if (pace.projected >= 85) paceColor = "#e3b341";
  }

  return (
    <div
      data-testid="usage-window"
      style={{
        display: "grid",
        gridTemplateColumns: "60px 1fr 40px " + SPARK_W + "px",
        alignItems: "center",
        columnGap: 10,
        rowGap: 3,
        marginTop: 10,
      }}
    >
      <span style={{ ...dim, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={label}>
        {label}
      </span>
      <Meter pct={w.usedPercent} label={`${AGENT_NAMES[provider]} ${label}`} color={brand} width="100%" />
      <b style={{ color: usageColor(w.usedPercent), fontWeight: 600, textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
        {pct}%
      </b>
      {spark ? (
        <svg width={SPARK_W} height={SPARK_H} role="img" aria-label={`${label} — ${histLabel}`} data-testid="usage-spark">
          <title>{histLabel}</title>
          <line x1={0} y1={SPARK_H - 0.5} x2={SPARK_W} y2={SPARK_H - 0.5} stroke="#2d333b" />
          <polyline points={spark} fill="none" stroke={brand} strokeWidth={1.4} strokeLinejoin="round" />
        </svg>
      ) : (
        <span />
      )}
      <span />
      <span style={{ gridColumn: "2 / -1", fontSize: 11, lineHeight: 1.4 }}>
        {w.resetsAtMs ? <span style={dim}>{t.resets(fmtWhen(w.resetsAtMs))}</span> : null}
        {w.resetsAtMs && paceText ? <span style={dim}> · </span> : null}
        {paceText ? (
          <span data-testid="usage-pace" style={{ color: paceColor }}>
            {paceText}
          </span>
        ) : null}
      </span>
    </div>
  );
}

function ProviderSection({ p, t, now, hist }: { p: ProviderUsage; t: UsageStrings; now: number; hist: UsageHistory }) {
  const name = AGENT_NAMES[p.provider];
  const reset = nextResetMs(p, now);
  const url = PLAN_USAGE_URL[p.provider];
  return (
    <section data-testid={`usage-provider-${p.provider}`} style={{ padding: "12px 14px", borderTop: "1px solid #2a2a30" }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
        <span
          aria-hidden
          style={{ width: 8, height: 8, borderRadius: 4, background: AGENT_COLORS[p.provider], alignSelf: "center", flexShrink: 0 }}
        />
        <b style={{ fontSize: 13, color: "#e6edf3" }}>{name}</b>
        {planName(p.plan) && <span style={dim}>· {planName(p.plan)}</span>}
        <span style={{ ...dim, flex: 1, fontSize: 11, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
          {p.status === "ok" && reset ? t.resetsIn(fmtDuration((reset - now) / 60_000, t)) : ""}
        </span>
        {url && (
          <button type="button" style={linkBtn} onClick={() => open(url)}>
            {t.openUsage}
          </button>
        )}
      </div>
      {p.status !== "ok" ? (
        <div style={{ ...dim, marginTop: 8, fontSize: 11 }}>
          {p.status === "expired" ? t.expired : t.failed(p.error ?? "?")}
        </div>
      ) : (
        p.windows.map((w, i) => <WindowRow key={i} provider={p.provider} w={w} t={t} now={now} hist={hist} />)
      )}
    </section>
  );
}

function ApiSection({ api, t }: { api: BackendTotals[]; t: UsageStrings }) {
  return (
    <section data-testid="usage-api" style={{ padding: "12px 14px", borderTop: "1px solid #2a2a30" }}>
      <b style={{ fontSize: 13, color: "#e6edf3" }}>{t.apiTitle}</b>
      {api.length === 0 ? (
        <div style={{ ...dim, marginTop: 6, fontSize: 11, lineHeight: 1.5 }}>{t.apiEmpty}</div>
      ) : (
        <>
          {api.map((b) => (
            <div key={b.id} data-testid="usage-api-backend" style={{ marginTop: 10 }}>
              <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
                <span style={{ color: "#e6edf3" }}>{b.name}</span>
                {b.provider && <span style={{ ...dim, fontSize: 11 }}>{API_PROVIDER_NAME[b.provider]}</span>}
                <span style={{ flex: 1 }} />
                {b.provider && (
                  <button type="button" style={linkBtn} onClick={() => open(API_USAGE_URL[b.provider!])}>
                    {t.openUsage}
                  </button>
                )}
              </div>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "auto 1fr",
                  columnGap: 10,
                  rowGap: 2,
                  marginTop: 4,
                  fontSize: 11,
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                <span style={dim}>{t.today}</span>
                <span>{t.tokens(fmtTokens(b.today.input), fmtTokens(b.today.output), b.today.requests)}</span>
                <span style={dim}>{t.month}</span>
                <span>{t.tokens(fmtTokens(b.month.input), fmtTokens(b.month.output), b.month.requests)}</span>
              </div>
            </div>
          ))}
          <div style={{ ...dim, marginTop: 10, fontSize: 11, lineHeight: 1.5 }}>{t.apiNote}</div>
        </>
      )}
    </section>
  );
}

export function UsagePanel({
  t,
  items,
  api,
  updatedAt,
  busy,
  onRefresh,
  onClose,
  anchor,
}: {
  t: UsageStrings;
  items: ProviderUsage[];
  api: BackendTotals[];
  updatedAt: number;
  busy: boolean;
  onRefresh: () => void;
  onClose: () => void;
  /** 표시줄 — 그걸 누르는 건 바깥 누르기로 치지 않는다(표시줄이 직접 여닫는다). */
  anchor: RefObject<HTMLElement | null>;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState(() => Date.now());
  // 새로 받을 때마다 기록도 다시 읽는다.
  const hist = useMemo(() => loadHistory(), [updatedAt]);

  useEffect(() => {
    setNow(Date.now());
    const iv = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(iv);
  }, [updatedAt]);

  useEffect(() => {
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    const onDown = (e: MouseEvent) => {
      const tgt = e.target as Node | null;
      if (!tgt) return;
      if (ref.current?.contains(tgt) || anchor.current?.contains(tgt)) return;
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    document.addEventListener("mousedown", onDown, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      document.removeEventListener("mousedown", onDown, true);
    };
  }, [onClose, anchor]);

  const ago = updatedAt
    ? now - updatedAt < 60_000
      ? t.justNow
      : t.minAgo(Math.floor((now - updatedAt) / 60_000))
    : null;

  return (
    <div
      ref={ref}
      role="dialog"
      aria-label={t.title}
      tabIndex={-1}
      data-testid="usage-panel"
      style={{
        position: "fixed",
        right: 10,
        bottom: 30,
        width: 400,
        maxWidth: "calc(100vw - 20px)",
        maxHeight: "min(72vh, 680px)",
        overflowY: "auto",
        background: "#1c1c21",
        border: "1px solid #33333a",
        borderRadius: 10,
        boxShadow: "0 12px 32px rgba(0,0,0,0.5)",
        color: "#c9d1d9",
        fontSize: 12,
        zIndex: 1800,
        outline: "none",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "10px 14px" }}>
        <b style={{ fontSize: 14, color: "#e6edf3" }}>{t.title}</b>
        {ago && <span style={{ ...dim, fontSize: 11 }}>{t.updated(ago)}</span>}
        <span style={{ flex: 1 }} />
        <button
          type="button"
          onClick={onRefresh}
          disabled={busy}
          title={t.refresh}
          aria-label={t.refresh}
          style={{
            background: "none",
            border: "1px solid #33333a",
            borderRadius: 6,
            color: busy ? "#555" : "#c9d1d9",
            cursor: busy ? "default" : "pointer",
            width: 26,
            height: 24,
            fontSize: 13,
          }}
        >
          {busy ? "…" : "↻"}
        </button>
        <button
          type="button"
          onClick={onClose}
          title={t.close}
          aria-label={t.close}
          style={{ background: "none", border: "none", color: "#8b949e", cursor: "pointer", fontSize: 16, width: 22, height: 24 }}
        >
          ×
        </button>
      </div>
      {items.map((p) => (
        <ProviderSection key={p.provider} p={p} t={t} now={now} hist={hist} />
      ))}
      <ApiSection api={api} t={t} />
      <div style={{ ...dim, padding: "10px 14px 12px", borderTop: "1px solid #2a2a30", fontSize: 10.5, lineHeight: 1.5 }}>
        {t.privacy}
      </div>
    </div>
  );
}
