/**
 * 왼쪽 패널의 에이전트 목록 (#187). 모든 탭의 AI 에이전트(Claude Code·Codex·Gemini CLI)와 상태 —
 * 답을 기다림·끝남·일하는 중·쉬는 중 — 를 한눈에 보여 주고, 누르면 그 탭·창으로 간다.
 * 상태는 Terminal이 화면으로 판정해 버스로 알린 것을 App이 모아 넘겨준다(aiActivity.ts).
 *
 * 에이전트 지휘판(#203): 탭을 옮기지 않고 여기서 답하고 지시한다.
 * - 답을 기다리는 행은 질문과 선택지를 단추로 보인다(agentMenu.ts) — 누르면 그 키를 보낸다.
 * - 행을 펼치면 화면 마지막 몇 줄과 지시 입력란. 여러 행을 골라 한 지시를 함께 보낼 수도 있다
 *   (답을 기다리는 행은 건너뛴다 — 입력한 글자가 메뉴 키로 읽힌다).
 * - 서버 tmux 세션의 에이전트(탭 없음)도 같은 행으로 보인다(serverAgents.ts).
 */
import { useEffect, useState } from "react";
import { AGENT_COLORS, AGENT_NAMES, type AgentKind, type AgentState } from "../aiActivity";
import { agentPreview, parseAgentMenu, type AgentMenu } from "../agentMenu";
import { LangDict, useT } from "../i18n";

/** 패널 하나의 에이전트 상태. unseen = 보지 않는 사이에 일을 마침(목록에서 "끝남"). */
export type PaneAgent = {
  agent: AgentKind;
  state: AgentState;
  since: number;
  unseen: boolean;
  /** 에이전트가 알려 준 진행률(#189). */
  progress?: number | null;
};
export type AgentRow = PaneAgent & {
  /** 행 식별자 — 탭 행은 paneId, 서버 행은 `srv:호스트:패널`. */
  key?: string;
  paneId: string;
  tabId: string;
  tabLabel: string;
  hostLabel: string | null;
  /** 지금 보고 있는 탭의 포커스 패널. */
  active: boolean;
  /** 서버 tmux 패널(탭 없음, #203). lines = 마지막으로 읽은 화면. */
  server?: { hostId: string; pane: string; session: string; window: string; lines: string[] };
};
export const rowKey = (r: AgentRow) => r.key ?? r.paneId;

type Shown = "blocked" | "done" | "working" | "idle";
export function shownState(a: PaneAgent): Shown {
  return a.state === "idle" ? (a.unseen ? "done" : "idle") : a.state;
}
const ORDER: Record<Shown, number> = { blocked: 0, done: 1, working: 2, idle: 3 };
/** 기다리는 것 먼저, 같은 상태끼리는 오래된 것 먼저. */
export function sortAgentRows(rows: AgentRow[]): AgentRow[] {
  return [...rows].sort((a, b) => ORDER[shownState(a)] - ORDER[shownState(b)] || a.since - b.since);
}

const STR: LangDict<{
  working: string;
  blocked: string;
  done: string;
  idle: string;
  empty: string;
  emptyHint: string;
  justNow: string;
  minutes: (n: number) => string;
  hours: (n: number) => string;
  jump: string;
}> = {
  en: { working: "Working", blocked: "Waiting for you", done: "Finished", idle: "Idle", empty: "No AI agents running", emptyHint: "Start Claude Code, Codex or Gemini CLI in a terminal tab. It shows up here with its status: working, waiting for you, or finished.", justNow: "now", minutes: (n) => `${n}m`, hours: (n) => `${n}h`, jump: "Go to this pane" },
  ko: { working: "일하는 중", blocked: "답을 기다림", done: "끝남", idle: "쉬는 중", empty: "실행 중인 AI 에이전트가 없습니다", emptyHint: "터미널 탭에서 Claude Code·Codex·Gemini CLI를 실행하면 여기에 상태(일하는 중·답을 기다림·끝남)와 함께 나타납니다.", justNow: "방금", minutes: (n) => `${n}분`, hours: (n) => `${n}시간`, jump: "이 창으로 이동" },
  es: { working: "Trabajando", blocked: "Espera tu respuesta", done: "Terminado", idle: "Inactivo", empty: "No hay agentes de IA en ejecución", emptyHint: "Inicia Claude Code, Codex o Gemini CLI en una pestaña de terminal. Aparecerá aquí con su estado: trabajando, esperando tu respuesta o terminado.", justNow: "ahora", minutes: (n) => `${n} min`, hours: (n) => `${n} h`, jump: "Ir a este panel" },
  zh: { working: "工作中", blocked: "等待你的回答", done: "已完成", idle: "空闲", empty: "没有正在运行的 AI 代理", emptyHint: "在终端标签页中启动 Claude Code、Codex 或 Gemini CLI，它会连同状态（工作中、等待你的回答、已完成）显示在这里。", justNow: "刚刚", minutes: (n) => `${n} 分钟`, hours: (n) => `${n} 小时`, jump: "转到此窗格" },
  ja: { working: "作業中", blocked: "回答待ち", done: "完了", idle: "待機中", empty: "実行中の AI エージェントはありません", emptyHint: "ターミナルタブで Claude Code・Codex・Gemini CLI を起動すると、状態（作業中・回答待ち・完了）と一緒にここに表示されます。", justNow: "たった今", minutes: (n) => `${n}分`, hours: (n) => `${n}時間`, jump: "このペインへ移動" },
  ru: { working: "Работает", blocked: "Ждёт ответа", done: "Готово", idle: "Простаивает", empty: "ИИ-агенты не запущены", emptyHint: "Запустите Claude Code, Codex или Gemini CLI во вкладке терминала — агент появится здесь со статусом: работает, ждёт ответа или готово.", justNow: "только что", minutes: (n) => `${n} мин`, hours: (n) => `${n} ч`, jump: "Перейти к этой панели" },
  fr: { working: "Au travail", blocked: "Attend votre réponse", done: "Terminé", idle: "Inactif", empty: "Aucun agent IA en cours", emptyHint: "Lancez Claude Code, Codex ou Gemini CLI dans un onglet de terminal. Il apparaît ici avec son état : au travail, en attente de votre réponse ou terminé.", justNow: "à l'instant", minutes: (n) => `${n} min`, hours: (n) => `${n} h`, jump: "Aller à ce panneau" },
  de: { working: "Arbeitet", blocked: "Wartet auf dich", done: "Fertig", idle: "Leerlauf", empty: "Keine KI-Agenten aktiv", emptyHint: "Starte Claude Code, Codex oder Gemini CLI in einem Terminal-Tab. Der Agent erscheint hier mit seinem Status: arbeitet, wartet auf dich oder fertig.", justNow: "gerade", minutes: (n) => `${n} Min.`, hours: (n) => `${n} Std.`, jump: "Zu diesem Bereich wechseln" },
  vi: { working: "Đang làm", blocked: "Chờ bạn trả lời", done: "Đã xong", idle: "Rảnh", empty: "Chưa có tác tử AI nào chạy", emptyHint: "Chạy Claude Code, Codex hoặc Gemini CLI trong một tab terminal. Nó sẽ hiện ở đây cùng trạng thái: đang làm, chờ bạn trả lời hoặc đã xong.", justNow: "vừa xong", minutes: (n) => `${n} phút`, hours: (n) => `${n} giờ`, jump: "Chuyển đến khung này" },
  id: { working: "Bekerja", blocked: "Menunggu jawaban Anda", done: "Selesai", idle: "Diam", empty: "Tidak ada agen AI yang berjalan", emptyHint: "Jalankan Claude Code, Codex, atau Gemini CLI di tab terminal. Agen akan muncul di sini beserta statusnya: bekerja, menunggu jawaban Anda, atau selesai.", justNow: "baru saja", minutes: (n) => `${n} mnt`, hours: (n) => `${n} jam`, jump: "Buka panel ini" },
  hi: { working: "काम कर रहा है", blocked: "आपके जवाब की प्रतीक्षा", done: "पूरा हुआ", idle: "खाली", empty: "कोई AI एजेंट नहीं चल रहा", emptyHint: "किसी टर्मिनल टैब में Claude Code, Codex या Gemini CLI चलाएँ। वह यहाँ अपनी स्थिति के साथ दिखेगा: काम कर रहा है, आपके जवाब की प्रतीक्षा, या पूरा हुआ।", justNow: "अभी", minutes: (n) => `${n} मि.`, hours: (n) => `${n} घं.`, jump: "इस पैन पर जाएँ" },
};

const STATE_COLOR: Record<Shown, string> = {
  blocked: "#e3b341",
  done: "#4a9eff",
  working: "#c792ea",
  idle: "#6e7681",
};

function StateIcon({ shown }: { shown: Shown }) {
  if (shown === "blocked") {
    return (
      <span
        className="wt-ai-blocked"
        style={{ width: 14, height: 14, borderRadius: "50%", background: STATE_COLOR.blocked, color: "#1e1e1e", fontSize: 10, fontWeight: 700, lineHeight: "14px", textAlign: "center", flexShrink: 0 }}
      >
        ?
      </span>
    );
  }
  if (shown === "working") {
    return (
      <span className="wt-ai-working" style={{ width: 14, textAlign: "center", color: STATE_COLOR.working, fontSize: 12, lineHeight: 1, flexShrink: 0 }}>
        ✻
      </span>
    );
  }
  return (
    <span style={{ width: 14, textAlign: "center", color: STATE_COLOR[shown], fontSize: 10, lineHeight: 1, flexShrink: 0 }}>
      {shown === "done" ? "●" : "○"}
    </span>
  );
}

function elapsed(ms: number, t: { justNow: string; minutes: (n: number) => string; hours: (n: number) => string }): string {
  const m = Math.floor(ms / 60_000);
  if (m < 1) return t.justNow;
  if (m < 60) return t.minutes(m);
  return t.hours(Math.floor(m / 60));
}

// 지휘판 문구(#203).
const ACT: LangDict<{
  launch: string;
  expand: string;
  instructPh: string;
  send: string;
  select: string;
  selected: (n: number) => string;
  sendAllPh: string;
  clear: string;
  sentNote: (sent: number, skipped: number) => string;
  answerInTab: string;
  chooseAbove: string;
  scanServers: string;
  scanServersTip: string;
  scanFailed: (hosts: string) => string;
  tmuxTip: string;
}> = {
  en: { launch: "Launch agents", expand: "Show the screen and send an instruction", instructPh: "Send an instruction (Enter)", send: "Send", select: "Select to send one instruction to several agents", selected: (n) => `${n} selected`, sendAllPh: "Instruction for the selected agents", clear: "Clear selection", sentNote: (a, b) => `Sent to ${a}${b ? ` · skipped ${b} waiting for an answer` : ""}`, answerInTab: "Open the tab to answer", chooseAbove: "Choose an option above", scanServers: "Also show tmux sessions on servers", scanServersTip: "Reads every tmux pane on servers that have an open SSH tab, over the same connection the file browser uses.", scanFailed: (h) => `Couldn't read (password not saved or jump host): ${h}`, tmuxTip: "tmux session on the server — no tab is showing it" },
  ko: { launch: "에이전트 띄우기", expand: "화면 보기·지시 보내기", instructPh: "지시 보내기 (Enter)", send: "보내기", select: "골라서 여러 에이전트에 한 번에 보내기", selected: (n) => `${n}개 선택`, sendAllPh: "고른 에이전트들에 보낼 지시", clear: "선택 해제", sentNote: (a, b) => `${a}곳에 보냄${b ? ` · 답을 기다리는 ${b}곳은 건너뜀` : ""}`, answerInTab: "탭을 열어 답하세요", chooseAbove: "위에서 고르세요", scanServers: "서버 tmux 세션도 보기", scanServersTip: "SSH 탭이 열린 서버의 모든 tmux 창을 파일 브라우저와 같은 연결로 읽습니다.", scanFailed: (h) => `읽지 못한 서버(비밀번호 미저장 또는 점프 호스트): ${h}`, tmuxTip: "서버의 tmux 세션 — 이 세션을 보여 주는 탭은 없습니다" },
  es: { launch: "Lanzar agentes", expand: "Ver la pantalla y enviar una instrucción", instructPh: "Enviar una instrucción (Intro)", send: "Enviar", select: "Selecciona para enviar una instrucción a varios agentes", selected: (n) => `${n} seleccionados`, sendAllPh: "Instrucción para los agentes seleccionados", clear: "Quitar selección", sentNote: (a, b) => `Enviado a ${a}${b ? ` · omitidos ${b} que esperan respuesta` : ""}`, answerInTab: "Abre la pestaña para responder", chooseAbove: "Elige una opción arriba", scanServers: "Mostrar también las sesiones tmux de los servidores", scanServersTip: "Lee todos los paneles tmux de los servidores con una pestaña SSH abierta, por la misma conexión que usa el explorador de archivos.", scanFailed: (h) => `No se pudo leer (contraseña no guardada o host de salto): ${h}`, tmuxTip: "Sesión tmux en el servidor: ninguna pestaña la muestra" },
  zh: { launch: "启动代理", expand: "查看屏幕并发送指令", instructPh: "发送指令（回车）", send: "发送", select: "选中后可一次向多个代理发送同一指令", selected: (n) => `已选 ${n} 个`, sendAllPh: "发给所选代理的指令", clear: "取消选择", sentNote: (a, b) => `已发送到 ${a} 个${b ? ` · 跳过 ${b} 个等待回答的` : ""}`, answerInTab: "打开标签页作答", chooseAbove: "请在上方选择", scanServers: "也显示服务器上的 tmux 会话", scanServersTip: "通过文件浏览器使用的同一连接，读取已打开 SSH 标签页的服务器上的所有 tmux 窗格。", scanFailed: (h) => `无法读取（未保存密码或跳板机）：${h}`, tmuxTip: "服务器上的 tmux 会话——没有标签页在显示它" },
  ja: { launch: "エージェントを起動", expand: "画面を見て指示を送る", instructPh: "指示を送る（Enter）", send: "送信", select: "選択すると複数のエージェントに同じ指示を送れます", selected: (n) => `${n} 件選択`, sendAllPh: "選択したエージェントへの指示", clear: "選択を解除", sentNote: (a, b) => `${a} 件に送信${b ? ` · 回答待ちの ${b} 件はスキップ` : ""}`, answerInTab: "タブを開いて回答してください", chooseAbove: "上で選んでください", scanServers: "サーバーの tmux セッションも表示", scanServersTip: "SSH タブが開いているサーバーのすべての tmux ペインを、ファイルブラウザーと同じ接続で読み取ります。", scanFailed: (h) => `読み取れません（パスワード未保存または踏み台ホスト）：${h}`, tmuxTip: "サーバーの tmux セッション — 表示しているタブはありません" },
  ru: { launch: "Запустить агентов", expand: "Показать экран и отправить указание", instructPh: "Отправить указание (Enter)", send: "Отправить", select: "Выберите, чтобы отправить одно указание нескольким агентам", selected: (n) => `Выбрано: ${n}`, sendAllPh: "Указание для выбранных агентов", clear: "Снять выбор", sentNote: (a, b) => `Отправлено: ${a}${b ? ` · пропущено ${b}, ждущих ответа` : ""}`, answerInTab: "Откройте вкладку, чтобы ответить", chooseAbove: "Выберите вариант выше", scanServers: "Показывать и сессии tmux на серверах", scanServersTip: "Читает все панели tmux на серверах с открытой SSH-вкладкой через то же соединение, что и файловый браузер.", scanFailed: (h) => `Не удалось прочитать (пароль не сохранён или хост-посредник): ${h}`, tmuxTip: "Сессия tmux на сервере — ни одна вкладка её не показывает" },
  fr: { launch: "Lancer des agents", expand: "Voir l'écran et envoyer une instruction", instructPh: "Envoyer une instruction (Entrée)", send: "Envoyer", select: "Sélectionnez pour envoyer une instruction à plusieurs agents", selected: (n) => `${n} sélectionné(s)`, sendAllPh: "Instruction pour les agents sélectionnés", clear: "Effacer la sélection", sentNote: (a, b) => `Envoyé à ${a}${b ? ` · ${b} en attente de réponse ignoré(s)` : ""}`, answerInTab: "Ouvrez l'onglet pour répondre", chooseAbove: "Choisissez une option ci-dessus", scanServers: "Afficher aussi les sessions tmux des serveurs", scanServersTip: "Lit tous les panneaux tmux des serveurs ayant un onglet SSH ouvert, par la même connexion que l'explorateur de fichiers.", scanFailed: (h) => `Lecture impossible (mot de passe non enregistré ou hôte de rebond) : ${h}`, tmuxTip: "Session tmux sur le serveur — aucun onglet ne l'affiche" },
  de: { launch: "Agenten starten", expand: "Bildschirm zeigen und Anweisung senden", instructPh: "Anweisung senden (Enter)", send: "Senden", select: "Auswählen, um eine Anweisung an mehrere Agenten zu senden", selected: (n) => `${n} ausgewählt`, sendAllPh: "Anweisung für die ausgewählten Agenten", clear: "Auswahl aufheben", sentNote: (a, b) => `An ${a} gesendet${b ? ` · ${b} wartende übersprungen` : ""}`, answerInTab: "Zum Antworten den Tab öffnen", chooseAbove: "Oben eine Option wählen", scanServers: "Auch tmux-Sitzungen auf Servern zeigen", scanServersTip: "Liest alle tmux-Bereiche auf Servern mit offenem SSH-Tab über dieselbe Verbindung wie der Dateibrowser.", scanFailed: (h) => `Nicht lesbar (Passwort nicht gespeichert oder Jump-Host): ${h}`, tmuxTip: "tmux-Sitzung auf dem Server – kein Tab zeigt sie" },
  vi: { launch: "Chạy tác tử", expand: "Xem màn hình và gửi chỉ dẫn", instructPh: "Gửi chỉ dẫn (Enter)", send: "Gửi", select: "Chọn để gửi một chỉ dẫn cho nhiều tác tử", selected: (n) => `Đã chọn ${n}`, sendAllPh: "Chỉ dẫn cho các tác tử đã chọn", clear: "Bỏ chọn", sentNote: (a, b) => `Đã gửi tới ${a}${b ? ` · bỏ qua ${b} đang chờ trả lời` : ""}`, answerInTab: "Mở tab để trả lời", chooseAbove: "Chọn một mục ở trên", scanServers: "Hiện cả phiên tmux trên máy chủ", scanServersTip: "Đọc mọi khung tmux trên các máy chủ đang mở tab SSH, qua cùng kết nối mà trình duyệt tệp dùng.", scanFailed: (h) => `Không đọc được (chưa lưu mật khẩu hoặc máy chủ trung gian): ${h}`, tmuxTip: "Phiên tmux trên máy chủ — không tab nào đang hiển thị" },
  id: { launch: "Jalankan agen", expand: "Lihat layar dan kirim instruksi", instructPh: "Kirim instruksi (Enter)", send: "Kirim", select: "Pilih untuk mengirim satu instruksi ke beberapa agen", selected: (n) => `${n} dipilih`, sendAllPh: "Instruksi untuk agen yang dipilih", clear: "Hapus pilihan", sentNote: (a, b) => `Terkirim ke ${a}${b ? ` · ${b} yang menunggu jawaban dilewati` : ""}`, answerInTab: "Buka tab untuk menjawab", chooseAbove: "Pilih opsi di atas", scanServers: "Tampilkan juga sesi tmux di server", scanServersTip: "Membaca semua panel tmux di server yang punya tab SSH terbuka, lewat koneksi yang sama dengan penjelajah berkas.", scanFailed: (h) => `Tidak bisa dibaca (kata sandi tidak disimpan atau host lompatan): ${h}`, tmuxTip: "Sesi tmux di server — tidak ada tab yang menampilkannya" },
  hi: { launch: "एजेंट चलाएँ", expand: "स्क्रीन देखें और निर्देश भेजें", instructPh: "निर्देश भेजें (Enter)", send: "भेजें", select: "कई एजेंटों को एक ही निर्देश भेजने के लिए चुनें", selected: (n) => `${n} चुने गए`, sendAllPh: "चुने गए एजेंटों के लिए निर्देश", clear: "चयन हटाएँ", sentNote: (a, b) => `${a} को भेजा${b ? ` · जवाब की प्रतीक्षा वाले ${b} छोड़े` : ""}`, answerInTab: "जवाब देने के लिए टैब खोलें", chooseAbove: "ऊपर कोई विकल्प चुनें", scanServers: "सर्वर के tmux सेशन भी दिखाएँ", scanServersTip: "जिन सर्वरों का SSH टैब खुला है, उनके सभी tmux पैन फ़ाइल ब्राउज़र वाले कनेक्शन से पढ़ता है।", scanFailed: (h) => `पढ़ा नहीं जा सका (पासवर्ड सेव नहीं या जंप होस्ट): ${h}`, tmuxTip: "सर्वर पर tmux सेशन — कोई टैब इसे नहीं दिखा रहा" },
};

export type AgentPanelProps = {
  rows: AgentRow[];
  onJump: (row: AgentRow) => void;
  /** 그 행의 지금 화면(메뉴·미리보기 읽기용). */
  screenOf?: (row: AgentRow) => string[];
  /** 메뉴 선택지 하나를 고른다. */
  onAnswer?: (row: AgentRow, menu: AgentMenu, index: number) => void;
  /** 지시를 보낸다. 답을 기다리는 행은 부르는 쪽이 건너뛴다. 보낸 수·건너뛴 수. */
  onSend?: (rows: AgentRow[], text: string) => { sent: number; skipped: number };
  onLaunch?: () => void;
  scanServers?: boolean;
  onScanServers?: (v: boolean) => void;
  /** 읽지 못한 서버 이름들. */
  scanFailed?: string[];
};

const btn: React.CSSProperties = {
  border: "1px solid #3a3a44",
  background: "#22222a",
  color: "#cdd3da",
  borderRadius: 5,
  fontSize: 11,
  padding: "3px 8px",
  cursor: "pointer",
};
const input: React.CSSProperties = {
  flex: 1,
  minWidth: 0,
  background: "#121216",
  border: "1px solid #3a3a44",
  borderRadius: 5,
  color: "#e6e6e6",
  fontSize: 12,
  padding: "4px 6px",
  outline: "none",
};

function Instruct({ placeholder, disabled, onSend, sendLabel }: { placeholder: string; disabled?: boolean; onSend: (text: string) => void; sendLabel: string }) {
  const [text, setText] = useState("");
  const go = () => {
    const v = text.trim();
    if (!v || disabled) return;
    onSend(v);
    setText("");
  };
  return (
    <div style={{ display: "flex", gap: 4, marginTop: 6 }}>
      <input
        value={text}
        disabled={disabled}
        placeholder={placeholder}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          // 한글 조합 중 Enter는 조합 확정이다.
          if (e.key === "Enter" && !e.nativeEvent.isComposing) {
            e.preventDefault();
            go();
          }
        }}
        style={{ ...input, opacity: disabled ? 0.5 : 1 }}
      />
      <button type="button" disabled={disabled || !text.trim()} onClick={go} style={{ ...btn, opacity: disabled || !text.trim() ? 0.5 : 1 }}>
        {sendLabel}
      </button>
    </div>
  );
}

export function AgentPanel({ rows, onJump, screenOf, onAnswer, onSend, onLaunch, scanServers, onScanServers, scanFailed }: AgentPanelProps) {
  const t = useT(STR);
  const a = useT(ACT);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set());
  const [note, setNote] = useState<string | null>(null);
  const hasBlocked = rows.some((r) => r.state === "blocked");
  const live = expanded.size > 0 || hasBlocked;
  // 경과 시간 글자를 30초마다, 펼친 행·기다리는 행이 있으면 화면을 1.5초마다 새로 그린다.
  const [, tick] = useState(0);
  useEffect(() => {
    if (rows.length === 0) return;
    const iv = window.setInterval(() => tick((n) => n + 1), live ? 1500 : 30_000);
    return () => clearInterval(iv);
  }, [rows.length, live]);
  // 사라진 행은 펼침·선택에서 뺀다.
  const keySig = rows.map(rowKey).join("\n");
  useEffect(() => {
    const keys = new Set(keySig.split("\n"));
    const prune = (s: ReadonlySet<string>) => {
      const n = [...s].filter((k) => keys.has(k));
      return n.length === s.size ? s : new Set(n);
    };
    setPicked(prune);
    setExpanded(prune);
  }, [keySig]);
  const pickedRows = rows.filter((r) => picked.has(rowKey(r)));
  useEffect(() => {
    if (!note) return;
    const id = window.setTimeout(() => setNote(null), 6000);
    return () => clearTimeout(id);
  }, [note]);

  const toggle = (set: ReadonlySet<string>, k: string) => {
    const n = new Set(set);
    if (n.has(k)) n.delete(k);
    else n.add(k);
    return n;
  };
  const send = (targets: AgentRow[], text: string) => {
    if (!onSend) return;
    const r = onSend(targets, text);
    setNote(a.sentNote(r.sent, r.skipped));
  };

  const toolbar = (onLaunch || onScanServers) && (
    <div style={{ display: "flex", alignItems: "center", gap: 6, padding: "6px 8px 4px" }}>
      {onLaunch && (
        <button type="button" data-testid="agent-launch" onClick={onLaunch} style={{ ...btn, fontSize: 12 }}>
          + {a.launch}
        </button>
      )}
    </div>
  );
  const footer = onScanServers && (
    <div style={{ padding: "6px 10px 8px", borderTop: "1px solid #2a2a30", fontSize: 11, color: "#8b949e" }}>
      <label title={a.scanServersTip} style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
        <input type="checkbox" data-testid="agent-scan-servers" checked={!!scanServers} onChange={(e) => onScanServers(e.target.checked)} />
        {a.scanServers}
      </label>
      {scanServers && scanFailed && scanFailed.length > 0 && (
        <div style={{ marginTop: 4, color: "#a0896a" }}>{a.scanFailed(scanFailed.join(", "))}</div>
      )}
    </div>
  );

  if (rows.length === 0) {
    return (
      <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
        {toolbar}
        <div data-testid="agent-panel-empty" style={{ flex: 1, padding: "12px 14px", color: "#7a8290", fontSize: 12, lineHeight: 1.6 }}>
          <div style={{ color: "#cdd3da", fontSize: 13, marginBottom: 6 }}>{t.empty}</div>
          {t.emptyHint}
        </div>
        {footer}
      </div>
    );
  }
  const now = Date.now();
  return (
    <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
      {toolbar}
      <div role="list" data-testid="agent-panel" style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "2px 6px 8px" }}>
        {sortAgentRows(rows).map((r) => {
          const k = rowKey(r);
          const shown = shownState(r);
          // 탭 이름에 서버 이름이 이미 있으면(tmux 탭 "w · demo-server") 다시 붙이지 않는다.
          const where = r.hostLabel && !r.tabLabel.includes(r.hostLabel) ? `${r.tabLabel} · ${r.hostLabel}` : r.tabLabel;
          const open = expanded.has(k);
          const needScreen = open || r.state === "blocked";
          const scr = needScreen ? (screenOf?.(r) ?? r.server?.lines ?? []) : [];
          const menu = r.state === "blocked" ? parseAgentMenu(scr) : null;
          const preview = open ? agentPreview(scr) : [];
          return (
            <div
              key={k}
              role="listitem"
              data-agent-state={shown}
              data-agent-key={k}
              style={{ marginBottom: 2, borderRadius: 6, background: r.active ? "#2a2a33" : "transparent" }}
            >
              <div style={{ display: "flex", alignItems: "flex-start", gap: 6, padding: "7px 6px 7px 4px" }}>
                {onSend && (
                  <input
                    type="checkbox"
                    aria-label={a.select}
                    title={a.select}
                    data-testid="agent-pick"
                    checked={picked.has(k)}
                    onChange={() => setPicked((p) => toggle(p, k))}
                    style={{ margin: "2px 0 0", flexShrink: 0, cursor: "pointer" }}
                  />
                )}
                <button
                  type="button"
                  title={t.jump}
                  data-testid="agent-jump"
                  onClick={() => onJump(r)}
                  style={{ display: "flex", alignItems: "flex-start", gap: 8, flex: 1, minWidth: 0, padding: 0, border: "none", background: "transparent", color: "#c9d1d9", textAlign: "left", cursor: "pointer", fontSize: 12 }}
                >
                  <span style={{ paddingTop: 1, display: "flex" }}>
                    <StateIcon shown={shown} />
                  </span>
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span style={{ display: "flex", alignItems: "baseline", gap: 6 }}>
                      <span style={{ color: AGENT_COLORS[r.agent], fontWeight: 600 }}>{AGENT_NAMES[r.agent]}</span>
                      {r.server && (
                        <span title={a.tmuxTip} style={{ fontSize: 10, color: "#7c9", border: "1px solid #355a45", borderRadius: 3, padding: "0 4px" }}>
                          tmux
                        </span>
                      )}
                      <span style={{ marginLeft: "auto", color: "#6e7681", fontSize: 11, fontVariantNumeric: "tabular-nums" }}>
                        {elapsed(now - r.since, t)}
                      </span>
                    </span>
                    <span style={{ display: "block", marginTop: 2, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", color: "#8b949e", fontSize: 11 }}>
                      <span style={{ color: STATE_COLOR[shown] }}>
                        {t[shown]}
                        {r.progress != null && shown !== "idle" && shown !== "done" ? ` ${Math.round(r.progress)}%` : ""}
                      </span>{" "}
                      · {where}
                    </span>
                  </span>
                </button>
                {onSend && (
                  <button
                    type="button"
                    aria-expanded={open}
                    title={a.expand}
                    data-testid="agent-expand"
                    onClick={() => setExpanded((e) => toggle(e, k))}
                    style={{ border: "none", background: "transparent", color: "#8b949e", cursor: "pointer", fontSize: 11, padding: "0 2px", flexShrink: 0 }}
                  >
                    {open ? "▾" : "▸"}
                  </button>
                )}
              </div>
              {(menu || (r.state === "blocked" && onAnswer)) && (
                <div data-testid="agent-menu" style={{ padding: "0 8px 8px 26px" }}>
                  {menu ? (
                    <>
                      {menu.question.length > 0 && (
                        <div style={{ color: "#9aa3ad", fontSize: 11, lineHeight: 1.45, marginBottom: 5, overflowWrap: "anywhere" }}>
                          {menu.question.slice(-3).map((q, i) => (
                            <div key={i}>{q}</div>
                          ))}
                        </div>
                      )}
                      <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                        {menu.options.map((o, i) => (
                          <button
                            key={i}
                            type="button"
                            title={o.label}
                            data-testid="agent-option"
                            onClick={() => onAnswer?.(r, menu, i)}
                            style={{ ...btn, textAlign: "left", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", borderColor: o.selected ? "#6b5a2a" : "#3a3a44" }}
                          >
                            {o.number != null ? `${o.number}. ` : ""}
                            {o.label}
                          </button>
                        ))}
                      </div>
                    </>
                  ) : (
                    <div style={{ color: "#8b949e", fontSize: 11 }}>{a.answerInTab}</div>
                  )}
                </div>
              )}
              {open && (
                <div data-testid="agent-detail" style={{ padding: "0 8px 8px 26px" }}>
                  {preview.length > 0 && (
                    <pre style={{ margin: 0, padding: "5px 6px", background: "#121216", borderRadius: 5, color: "#aab2bc", fontSize: 10.5, lineHeight: 1.4, whiteSpace: "pre-wrap", overflowWrap: "anywhere", maxHeight: 120, overflow: "hidden" }}>
                      {preview.join("\n")}
                    </pre>
                  )}
                  {onSend && (
                    <Instruct
                      placeholder={r.state === "blocked" ? a.chooseAbove : a.instructPh}
                      disabled={r.state === "blocked"}
                      sendLabel={a.send}
                      onSend={(text) => send([r], text)}
                    />
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {onSend && pickedRows.length > 0 && (
        <div data-testid="agent-compose" style={{ padding: "6px 8px", borderTop: "1px solid #2a2a30" }}>
          <div style={{ display: "flex", alignItems: "center", fontSize: 11, color: "#8b949e" }}>
            {a.selected(pickedRows.length)}
            <button type="button" onClick={() => setPicked(new Set())} style={{ marginLeft: "auto", border: "none", background: "transparent", color: "#8b949e", cursor: "pointer", fontSize: 11 }}>
              {a.clear}
            </button>
          </div>
          <Instruct placeholder={a.sendAllPh} sendLabel={a.send} onSend={(text) => send(pickedRows, text)} />
        </div>
      )}
      {note && (
        <div data-testid="agent-note" style={{ padding: "4px 10px", fontSize: 11, color: "#7c9" }}>
          {note}
        </div>
      )}
      {footer}
    </div>
  );
}
