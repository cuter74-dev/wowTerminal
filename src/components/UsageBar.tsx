// 하단 AI 사용량 표시줄 (#181) — Claude·OpenAI(Codex)·Gemini 요금제 한도 사용률.
// 백엔드 `ai_usage`가 이 컴퓨터의 각 CLI 로그인으로 그 회사 서버에서 받아 온다(토큰은 저장·전송
// 하지 않는다). 로그인된 회사만 보이고, 하나도 없으면 줄 자체를 그리지 않는다.
// 누르면 자세한 사용량 창(#200)이 열린다 — 속도 예상·7일 기록·종량제 API 토큰.
import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { LangDict, useT } from "../i18n";
import { AGENT_COLORS, AGENT_NAMES } from "../aiActivity";
import { addSnapshot, loadHistory, saveHistory } from "../usageInsights";
import { API_USAGE_EVENT, fmtTokens, loadApiUsage, summarizeApiUsage, type BackendTotals } from "../apiUsage";
import { UsagePanel } from "./UsagePanel";

export type UsageWindow = {
  name: string | null;
  usedPercent: number;
  windowMinutes: number | null;
  resetsAtMs: number | null;
};
export type ProviderUsage = {
  provider: "claude" | "codex" | "gemini";
  status: "ok" | "expired" | "error";
  plan: string | null;
  windows: UsageWindow[];
  error: string | null;
};

const REFRESH_MS = 5 * 60 * 1000;
const FOCUS_MIN_GAP_MS = 60 * 1000;

// 회사 이름과 대표색(#184) — 에이전트 목록(#187)과 같은 값을 쓴다.
const NAMES = AGENT_NAMES;
const BRAND = AGENT_COLORS;

export type UsageStrings = {
  fiveHour: string;
  week: string;
  resets: (when: string) => string;
  expired: string;
  failed: (why: string) => string;
  refreshHint: string;
  // 사용량 창(#200)
  title: string;
  updated: (rel: string) => string;
  justNow: string;
  minAgo: (n: number) => string;
  refresh: string;
  close: string;
  resetsIn: (d: string) => string;
  paceOk: (pct: number) => string;
  paceOut: (d: string) => string;
  full: string;
  openUsage: string;
  history: string;
  history24: string;
  apiTitle: string;
  today: string;
  month: string;
  tokens: (inp: string, out: string, n: number) => string;
  apiEmpty: string;
  apiNote: string;
  privacy: string;
  d: string;
  h: string;
  m: string;
};

const STR: LangDict<UsageStrings> = {
  en: {
    fiveHour: "5h", week: "7d", resets: (w) => `resets ${w}`, expired: "login expired — open the CLI once to refresh", failed: (w) => `couldn't load (${w})`, refreshHint: "Show usage details",
    title: "Usage", updated: (r) => `Updated ${r}`, justNow: "just now", minAgo: (n) => `${n} min ago`, refresh: "Refresh", close: "Close",
    resetsIn: (d) => `resets in ${d}`, paceOk: (p) => `at this pace ~${p}% by reset`, paceOut: (d) => `at this pace runs out in ~${d}`, full: "limit reached",
    openUsage: "Usage page ↗", history: "last 7 days", history24: "last 24 hours", apiTitle: "AI assistant · pay as you go", today: "Today", month: "This month",
    tokens: (i, o, n) => `${i} in · ${o} out · ${n} req`,
    apiEmpty: "Use the AI assistant with an API key (pay as you go) and its tokens add up here.",
    apiNote: "Tokens as each API reported them, counted on this computer. Charges are on the provider's page.",
    privacy: "Plan usage uses each CLI's existing sign-in and asks only that company. Nothing is stored or sent elsewhere.",
    d: "d", h: "h", m: "m",
  },
  ko: {
    fiveHour: "5시간", week: "주간", resets: (w) => `${w}에 다시 채워짐`, expired: "로그인 만료 — CLI를 한 번 열면 갱신됩니다", failed: (w) => `불러오지 못함 (${w})`, refreshHint: "자세한 사용량 보기",
    title: "사용량", updated: (r) => `${r} 갱신`, justNow: "방금", minAgo: (n) => `${n}분 전`, refresh: "새로 고침", close: "닫기",
    resetsIn: (d) => `${d} 후 초기화`, paceOk: (p) => `이 속도면 초기화 때 약 ${p}%`, paceOut: (d) => `이 속도면 약 ${d} 뒤 다 씀`, full: "한도 다 씀",
    openUsage: "사용량 페이지 ↗", history: "최근 7일", history24: "최근 24시간", apiTitle: "AI 어시스턴트 · 종량제", today: "오늘", month: "이번 달",
    tokens: (i, o, n) => `입력 ${i} · 출력 ${o} · ${n}회`,
    apiEmpty: "AI 어시스턴트를 API 키(종량제)로 쓰면 여기에 토큰이 쌓입니다.",
    apiNote: "각 API가 알려 준 토큰을 이 컴퓨터에서 센 값입니다. 요금은 각 회사 페이지에서 확인하세요.",
    privacy: "요금제 사용량은 각 CLI의 로그인으로 그 회사에만 묻습니다. 저장하거나 다른 곳에 보내지 않습니다.",
    d: "일", h: "시간", m: "분",
  },
  es: {
    fiveHour: "5 h", week: "7 d", resets: (w) => `se restablece ${w}`, expired: "sesión caducada — abre la CLI una vez para renovarla", failed: (w) => `no se pudo cargar (${w})`, refreshHint: "Ver detalles de uso",
    title: "Uso", updated: (r) => `Actualizado ${r}`, justNow: "ahora mismo", minAgo: (n) => `hace ${n} min`, refresh: "Actualizar", close: "Cerrar",
    resetsIn: (d) => `se restablece en ${d}`, paceOk: (p) => `a este ritmo ~${p}% al restablecerse`, paceOut: (d) => `a este ritmo se agota en ~${d}`, full: "límite alcanzado",
    openUsage: "Página de uso ↗", history: "últimos 7 días", history24: "últimas 24 horas", apiTitle: "Asistente de IA · pago por uso", today: "Hoy", month: "Este mes",
    tokens: (i, o, n) => `${i} entrada · ${o} salida · ${n} sol.`,
    apiEmpty: "Usa el asistente de IA con una clave API (pago por uso) y sus tokens se suman aquí.",
    apiNote: "Tokens según cada API, contados en este equipo. Los cargos están en la página del proveedor.",
    privacy: "El uso del plan usa el inicio de sesión de cada CLI y solo consulta a esa empresa. No se guarda ni se envía a otro sitio.",
    d: " d", h: " h", m: " min",
  },
  zh: {
    fiveHour: "5小时", week: "每周", resets: (w) => `${w} 重置`, expired: "登录已过期 — 打开一次 CLI 即可刷新", failed: (w) => `加载失败（${w}）`, refreshHint: "查看用量详情",
    title: "用量", updated: (r) => `${r}更新`, justNow: "刚刚", minAgo: (n) => `${n} 分钟前`, refresh: "刷新", close: "关闭",
    resetsIn: (d) => `${d}后重置`, paceOk: (p) => `按此速度，重置时约 ${p}%`, paceOut: (d) => `按此速度约 ${d}后用完`, full: "已达上限",
    openUsage: "用量页面 ↗", history: "最近 7 天", history24: "最近 24 小时", apiTitle: "AI 助手 · 按量付费", today: "今天", month: "本月",
    tokens: (i, o, n) => `输入 ${i} · 输出 ${o} · ${n} 次`,
    apiEmpty: "用 API 密钥（按量付费）使用 AI 助手时，令牌数会累计在这里。",
    apiNote: "按各 API 返回的令牌数在本机统计。费用请在各服务商页面查看。",
    privacy: "套餐用量使用各 CLI 已有的登录，只向该公司查询。不会保存或发送到其他地方。",
    d: "天", h: "小时", m: "分钟",
  },
  ja: {
    fiveHour: "5時間", week: "週間", resets: (w) => `${w} にリセット`, expired: "ログイン期限切れ — CLI を一度開くと更新されます", failed: (w) => `読み込めません（${w}）`, refreshHint: "使用量の詳細を表示",
    title: "使用量", updated: (r) => `更新: ${r}`, justNow: "たった今", minAgo: (n) => `${n} 分前`, refresh: "更新", close: "閉じる",
    resetsIn: (d) => `${d}後にリセット`, paceOk: (p) => `このペースならリセット時に約 ${p}%`, paceOut: (d) => `このペースだと約 ${d}後に使い切ります`, full: "上限に達しました",
    openUsage: "使用量ページ ↗", history: "過去 7 日", history24: "過去 24 時間", apiTitle: "AI アシスタント · 従量課金", today: "今日", month: "今月",
    tokens: (i, o, n) => `入力 ${i} · 出力 ${o} · ${n} 回`,
    apiEmpty: "AI アシスタントを API キー（従量課金）で使うと、ここにトークンが積み上がります。",
    apiNote: "各 API が返したトークン数をこのコンピューターで数えた値です。料金は各社のページで確認してください。",
    privacy: "プランの使用量は各 CLI のログインでその会社にだけ問い合わせます。保存したり他へ送ったりしません。",
    d: "日", h: "時間", m: "分",
  },
  ru: {
    fiveHour: "5 ч", week: "неделя", resets: (w) => `сброс ${w}`, expired: "вход истёк — откройте CLI один раз, чтобы обновить", failed: (w) => `не удалось загрузить (${w})`, refreshHint: "Подробности использования",
    title: "Использование", updated: (r) => `Обновлено ${r}`, justNow: "только что", minAgo: (n) => `${n} мин назад`, refresh: "Обновить", close: "Закрыть",
    resetsIn: (d) => `сброс через ${d}`, paceOk: (p) => `в таком темпе ~${p}% к сбросу`, paceOut: (d) => `в таком темпе закончится через ~${d}`, full: "лимит исчерпан",
    openUsage: "Страница использования ↗", history: "последние 7 дней", history24: "последние 24 часа", apiTitle: "ИИ-ассистент · оплата по факту", today: "Сегодня", month: "Этот месяц",
    tokens: (i, o, n) => `вход ${i} · выход ${o} · ${n} запр.`,
    apiEmpty: "Используйте ИИ-ассистента с API-ключом (оплата по факту), и его токены будут суммироваться здесь.",
    apiNote: "Токены по данным каждого API, подсчитаны на этом компьютере. Списания — на странице провайдера.",
    privacy: "Использование тарифа берётся по входу каждого CLI и запрашивается только у этой компании. Ничего не сохраняется и не отправляется в другие места.",
    d: " д", h: " ч", m: " мин",
  },
  fr: {
    fiveHour: "5 h", week: "7 j", resets: (w) => `réinitialisé ${w}`, expired: "connexion expirée — ouvrez la CLI une fois pour la renouveler", failed: (w) => `chargement impossible (${w})`, refreshHint: "Voir le détail de l'utilisation",
    title: "Utilisation", updated: (r) => `Mis à jour ${r}`, justNow: "à l'instant", minAgo: (n) => `il y a ${n} min`, refresh: "Actualiser", close: "Fermer",
    resetsIn: (d) => `réinitialisé dans ${d}`, paceOk: (p) => `à ce rythme ~${p} % à la réinitialisation`, paceOut: (d) => `à ce rythme épuisé dans ~${d}`, full: "limite atteinte",
    openUsage: "Page d'utilisation ↗", history: "7 derniers jours", history24: "dernières 24 heures", apiTitle: "Assistant IA · paiement à l'usage", today: "Aujourd'hui", month: "Ce mois-ci",
    tokens: (i, o, n) => `${i} entrée · ${o} sortie · ${n} req.`,
    apiEmpty: "Utilisez l'assistant IA avec une clé API (paiement à l'usage) et ses jetons s'additionnent ici.",
    apiNote: "Jetons tels que chaque API les indique, comptés sur cet ordinateur. Les frais sont sur la page du fournisseur.",
    privacy: "L'utilisation du forfait passe par la connexion de chaque CLI et n'interroge que cette entreprise. Rien n'est stocké ni envoyé ailleurs.",
    d: " j", h: " h", m: " min",
  },
  de: {
    fiveHour: "5 Std.", week: "7 T.", resets: (w) => `zurückgesetzt ${w}`, expired: "Anmeldung abgelaufen — CLI einmal öffnen zum Erneuern", failed: (w) => `nicht geladen (${w})`, refreshHint: "Nutzungsdetails anzeigen",
    title: "Nutzung", updated: (r) => `Aktualisiert ${r}`, justNow: "gerade eben", minAgo: (n) => `vor ${n} Min.`, refresh: "Aktualisieren", close: "Schließen",
    resetsIn: (d) => `zurückgesetzt in ${d}`, paceOk: (p) => `bei diesem Tempo ~${p} % bis zum Reset`, paceOut: (d) => `bei diesem Tempo aufgebraucht in ~${d}`, full: "Limit erreicht",
    openUsage: "Nutzungsseite ↗", history: "letzte 7 Tage", history24: "letzte 24 Stunden", apiTitle: "KI-Assistent · nutzungsbasiert", today: "Heute", month: "Dieser Monat",
    tokens: (i, o, n) => `${i} ein · ${o} aus · ${n} Anfr.`,
    apiEmpty: "Nutze den KI-Assistenten mit einem API-Schlüssel (nutzungsbasiert), dann werden seine Tokens hier gezählt.",
    apiNote: "Tokens laut jeder API, auf diesem Computer gezählt. Kosten stehen auf der Seite des Anbieters.",
    privacy: "Die Tarifnutzung verwendet die vorhandene Anmeldung jeder CLI und fragt nur diese Firma. Nichts wird gespeichert oder anderswohin gesendet.",
    d: " T.", h: " Std.", m: " Min.",
  },
  vi: {
    fiveHour: "5 giờ", week: "tuần", resets: (w) => `đặt lại lúc ${w}`, expired: "đăng nhập hết hạn — mở CLI một lần để làm mới", failed: (w) => `không tải được (${w})`, refreshHint: "Xem chi tiết mức sử dụng",
    title: "Mức sử dụng", updated: (r) => `Cập nhật ${r}`, justNow: "vừa xong", minAgo: (n) => `${n} phút trước`, refresh: "Làm mới", close: "Đóng",
    resetsIn: (d) => `đặt lại sau ${d}`, paceOk: (p) => `với tốc độ này ~${p}% khi đặt lại`, paceOut: (d) => `với tốc độ này sẽ hết sau ~${d}`, full: "đã hết hạn mức",
    openUsage: "Trang mức sử dụng ↗", history: "7 ngày qua", history24: "24 giờ qua", apiTitle: "Trợ lý AI · trả theo mức dùng", today: "Hôm nay", month: "Tháng này",
    tokens: (i, o, n) => `vào ${i} · ra ${o} · ${n} lần`,
    apiEmpty: "Dùng trợ lý AI bằng khóa API (trả theo mức dùng) thì số token sẽ được cộng dồn ở đây.",
    apiNote: "Số token theo từng API báo, được đếm trên máy này. Chi phí xem ở trang của nhà cung cấp.",
    privacy: "Mức dùng gói dựa trên đăng nhập sẵn có của từng CLI và chỉ hỏi công ty đó. Không lưu hay gửi đi nơi khác.",
    d: " ngày", h: " giờ", m: " phút",
  },
  id: {
    fiveHour: "5 jam", week: "mingguan", resets: (w) => `direset ${w}`, expired: "login kedaluwarsa — buka CLI sekali untuk memperbarui", failed: (w) => `gagal memuat (${w})`, refreshHint: "Lihat detail pemakaian",
    title: "Pemakaian", updated: (r) => `Diperbarui ${r}`, justNow: "baru saja", minAgo: (n) => `${n} mnt lalu`, refresh: "Muat ulang", close: "Tutup",
    resetsIn: (d) => `direset dalam ${d}`, paceOk: (p) => `dengan laju ini ~${p}% saat reset`, paceOut: (d) => `dengan laju ini habis dalam ~${d}`, full: "batas tercapai",
    openUsage: "Halaman pemakaian ↗", history: "7 hari terakhir", history24: "24 jam terakhir", apiTitle: "Asisten AI · bayar sesuai pemakaian", today: "Hari ini", month: "Bulan ini",
    tokens: (i, o, n) => `masuk ${i} · keluar ${o} · ${n} permintaan`,
    apiEmpty: "Pakai asisten AI dengan kunci API (bayar sesuai pemakaian) dan tokennya terkumpul di sini.",
    apiNote: "Token sesuai laporan tiap API, dihitung di komputer ini. Tagihan ada di halaman penyedia.",
    privacy: "Pemakaian paket memakai login yang sudah ada di tiap CLI dan hanya bertanya ke perusahaan itu. Tidak disimpan atau dikirim ke tempat lain.",
    d: " hari", h: " jam", m: " mnt",
  },
  hi: {
    fiveHour: "5 घं.", week: "साप्ताहिक", resets: (w) => `${w} पर रीसेट`, expired: "लॉगिन समाप्त — ताज़ा करने के लिए CLI एक बार खोलें", failed: (w) => `लोड नहीं हुआ (${w})`, refreshHint: "उपयोग का विवरण देखें",
    title: "उपयोग", updated: (r) => `अपडेट: ${r}`, justNow: "अभी", minAgo: (n) => `${n} मि. पहले`, refresh: "ताज़ा करें", close: "बंद करें",
    resetsIn: (d) => `${d} में रीसेट`, paceOk: (p) => `इस गति से रीसेट तक ~${p}%`, paceOut: (d) => `इस गति से ~${d} में खत्म`, full: "सीमा पूरी",
    openUsage: "उपयोग पेज ↗", history: "पिछले 7 दिन", history24: "पिछले 24 घंटे", apiTitle: "AI सहायक · जितना उपयोग उतना भुगतान", today: "आज", month: "इस महीने",
    tokens: (i, o, n) => `इनपुट ${i} · आउटपुट ${o} · ${n} अनुरोध`,
    apiEmpty: "AI सहायक को API कुंजी (उपयोग के अनुसार भुगतान) से चलाएँ, तो उसके टोकन यहाँ जुड़ते हैं।",
    apiNote: "हर API के बताए टोकन, इसी कंप्यूटर पर गिने गए। शुल्क प्रदाता के पेज पर देखें।",
    privacy: "प्लान उपयोग हर CLI के मौजूदा लॉगिन से केवल उसी कंपनी से पूछा जाता है। कुछ भी सहेजा या कहीं और भेजा नहीं जाता।",
    d: " दिन", h: " घं.", m: " मि.",
  },
};

/** 퍼센트 숫자 색 — 넉넉함(무채색)·주의(노랑, 60% 이상)·임박(빨강, 85% 이상). */
export function usageColor(pct: number): string {
  if (pct >= 85) return "#f85149";
  if (pct >= 60) return "#e3b341";
  return "#c9d1d9";
}

/** 막대 색 — 회사 대표색, 거의 다 썼으면(85% 이상) 빨강(#185). */
export function meterColor(pct: number, brand: string): string {
  return pct >= 85 ? "#f85149" : brand;
}

/** 작은 막대 게이지(#184). 조금이라도 썼으면 최소 2px은 보이게 채운다. */
export function Meter({
  pct,
  label,
  color,
  width = 46,
}: {
  pct: number;
  label: string;
  color: string;
  width?: number | string;
}) {
  const v = Math.max(0, Math.min(100, pct));
  return (
    <span
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(v)}
      style={{
        display: "inline-block",
        position: "relative",
        width,
        height: 6,
        borderRadius: 3,
        background: "#2d333b",
        overflow: "hidden",
        flexShrink: 0,
      }}
    >
      <span
        data-fill
        style={{
          position: "absolute",
          left: 0,
          top: 0,
          bottom: 0,
          width: `${v}%`,
          minWidth: v > 0 ? 2 : 0,
          borderRadius: 3,
          background: meterColor(v, color),
          transition: "width 0.4s ease",
        }}
      />
    </span>
  );
}

/** 창 이름: 모델 이름이 있으면 그것, 아니면 5시간·주간. */
export function windowLabel(w: UsageWindow, t: { fiveHour: string; week: string }): string {
  if (w.name) return w.name;
  if (w.windowMinutes === 300) return t.fiveHour;
  if (w.windowMinutes === 10080) return t.week;
  if (w.windowMinutes) return w.windowMinutes % 60 === 0 ? `${w.windowMinutes / 60}h` : `${w.windowMinutes}m`;
  return "";
}

export function fmtWhen(ms: number): string {
  const d = new Date(ms);
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay
    ? d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleString(undefined, { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function UsageBar({ enabled }: { enabled: boolean }) {
  const t = useT(STR);
  const [items, setItems] = useState<ProviderUsage[]>([]);
  const [updatedAt, setUpdatedAt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [api, setApi] = useState<BackendTotals[]>(() => summarizeApiUsage(loadApiUsage(), Date.now()));
  const lastRef = useRef(0);
  const busyRef = useRef(false);
  const barRef = useRef<HTMLDivElement>(null);

  const refresh = useCallback(async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const r = await invoke<ProviderUsage[]>("ai_usage");
      const list = Array.isArray(r) ? r : [];
      setItems(list);
      const now = Date.now();
      lastRef.current = now;
      setUpdatedAt(now);
      // 7일 그래프용 기록(#200) — 이 컴퓨터에만.
      saveHistory(addSnapshot(loadHistory(), list, now));
    } catch {
      /* 다음 주기에 다시 */
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    if (!enabled) {
      setItems([]);
      setOpen(false);
      return;
    }
    void refresh();
    const iv = window.setInterval(() => void refresh(), REFRESH_MS);
    const onFocus = () => {
      if (Date.now() - lastRef.current > FOCUS_MIN_GAP_MS) void refresh();
    };
    window.addEventListener("focus", onFocus);
    return () => {
      clearInterval(iv);
      window.removeEventListener("focus", onFocus);
    };
  }, [enabled, refresh]);

  // 종량제 토큰(#200) — AI 패널이 응답을 받을 때마다, 다른 창에서 바뀌어도 다시 센다.
  useEffect(() => {
    const reload = () => setApi(summarizeApiUsage(loadApiUsage(), Date.now()));
    const onStorage = (e: StorageEvent) => {
      if (e.key === null || e.key === "wt.apiUsage.v1") reload();
    };
    window.addEventListener(API_USAGE_EVENT, reload);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(API_USAGE_EVENT, reload);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const toggle = () => {
    setOpen((o) => {
      if (!o) {
        setApi(summarizeApiUsage(loadApiUsage(), Date.now()));
        if (Date.now() - lastRef.current > FOCUS_MIN_GAP_MS) void refresh();
      }
      return !o;
    });
  };

  const apiToday = api.reduce((n, b) => n + b.today.input + b.today.output, 0);
  if (!enabled || (items.length === 0 && api.length === 0)) return null;
  return (
    <>
    <div
      ref={barRef}
      data-testid="usage-bar"
      role="button"
      tabIndex={0}
      aria-haspopup="dialog"
      aria-expanded={open}
      onClick={toggle}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          toggle();
        }
      }}
      title={t.refreshHint}
      style={{
        display: "flex",
        justifyContent: "flex-end",
        alignItems: "center",
        gap: 18,
        height: 22,
        padding: "0 10px",
        borderTop: "1px solid #2a2a30",
        background: "#18181c",
        fontSize: 11,
        color: "#8b949e",
        cursor: "pointer",
        userSelect: "none",
        flexShrink: 0,
        overflow: "hidden",
        whiteSpace: "nowrap",
      }}
    >
      {items.map((p) => {
        const name = NAMES[p.provider];
        if (p.status !== "ok") {
          const why = p.status === "expired" ? t.expired : t.failed(p.error ?? "?");
          return (
            <span key={p.provider} title={`${name}: ${why}`} style={{ opacity: 0.6 }}>
              {name} —
            </span>
          );
        }
        // Gemini처럼 모델별 창이 여럿이면 가장 많이 쓴 것 하나만 보이고 나머지는 툴팁에.
        const shown = p.provider === "gemini" ? p.windows.slice(0, 1) : p.windows.slice(0, 3);
        const tip = [
          `${name}${p.plan ? ` (${p.plan})` : ""}`,
          ...p.windows.map(
            (w) =>
              `${windowLabel(w, t)} ${Math.round(w.usedPercent)}%` +
              (w.resetsAtMs ? ` — ${t.resets(fmtWhen(w.resetsAtMs))}` : ""),
          ),
        ].join("\n");
        return (
          <span key={p.provider} title={tip} style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
            <span style={{ color: BRAND[p.provider], fontWeight: 600 }}>{name}</span>
            {shown.map((w, i) => (
              <span key={i} style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                <span>{windowLabel(w, t)}</span>
                <Meter
                  pct={w.usedPercent}
                  label={`${name} ${windowLabel(w, t)}`}
                  color={BRAND[p.provider]}
                />
                <b
                  style={{
                    color: usageColor(w.usedPercent),
                    fontWeight: 600,
                    minWidth: 28,
                    textAlign: "right",
                    fontVariantNumeric: "tabular-nums",
                  }}
                >
                  {Math.round(w.usedPercent)}%
                </b>
              </span>
            ))}
          </span>
        );
      })}
      {apiToday > 0 && (
        <span
          data-testid="usage-bar-api"
          title={`${t.apiTitle} — ${t.today} ${fmtTokens(apiToday)}`}
          style={{ display: "inline-flex", alignItems: "center", gap: 5 }}
        >
          <span style={{ color: "#c9d1d9", fontWeight: 600 }}>API</span>
          <b style={{ color: "#c9d1d9", fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>{fmtTokens(apiToday)}</b>
        </span>
      )}
    </div>
    {open && (
      <UsagePanel
        t={t}
        items={items}
        api={api}
        updatedAt={updatedAt}
        busy={busy}
        onRefresh={() => void refresh()}
        onClose={() => setOpen(false)}
        anchor={barRef}
      />
    )}
    </>
  );
}
