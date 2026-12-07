import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { invoke } from "@tauri-apps/api/core";
import { message, save } from "@tauri-apps/plugin-dialog";
import { writeTextFile } from "@tauri-apps/plugin-fs";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getAllWebviewWindows } from "@tauri-apps/api/webviewWindow";
import { emit, listen } from "@tauri-apps/api/event";
import {
  isPermissionGranted,
  requestPermission,
  sendNotification,
} from "@tauri-apps/plugin-notification";
import { onAgentStatus, onCommandDone, onPaneNotice, onTitleChange, onTmuxScreen } from "./commandBus";
import { matchTmuxSession, resolveTmuxSession } from "./tmuxScreen";
import { AGENT_NAMES } from "./aiActivity";
import { AgentPanel, rowKey, type AgentRow, type PaneAgent } from "./components/AgentPanel";
import { AgentLaunchModal } from "./components/AgentLaunchModal";
import { keyBytes, menuKeys, type AgentMenu, type MenuKey } from "./agentMenu";
import { folderBase, launchLine, localLaunchInput, sessionNameFor, sshLaunchInput, type LaunchTask } from "./agentLaunch";
import { dropServerHost, mergeServerScan, serverAgentKey, type RemotePane, type ServerAgent } from "./serverAgents";
import { UpdateBanner } from "./components/UpdateBanner";
import { startUpdateChecks } from "./updates";
import { connectInput } from "./hostStartup";
import { getHistory } from "./commandHistory";
import { loadSnippets } from "./snippets";
import { CommandPalette, PaletteItem } from "./components/CommandPalette";
import { SessionDashboard, DashRow } from "./components/SessionDashboard";
import { TmuxPicker, attachInput as tmuxAttachInput } from "./components/TmuxPicker";
import { loadSessionSnapshot, saveSessionSnapshot } from "./sessionRestore";
import { selfTestRequested, clearSelfTest, runInputSelfTest } from "./inputSelfTest";
import { PortForwardModal } from "./components/PortForwardModal";
import { TitleBar } from "./components/TitleBar";
import { TabBar } from "./components/TabBar";
import { TabContextMenu } from "./components/TabContextMenu";
import { HostList } from "./components/HostList";
import { AIPanel } from "./components/AIPanel";
import { PaneView } from "./components/PaneView";
import { FileBrowser } from "./components/FileBrowser";
import { FilePanel, isOverFilePanel } from "./components/FilePanel";
import { UsageBar } from "./components/UsageBar";
import { LeftPanel, LeftMode, loadLeftMode, saveLeftMode } from "./components/LeftPanel";
import { UnsavedDialog } from "./components/UnsavedDialog";
import {
  FileDoc,
  UnsavedChoice,
  UnsavedReason,
  checkExternal,
  closeDoc,
  dirtyDocs,
  getDocs,
  guardUnsaved,
  onDocRedirect,
  onSaveAllStopped,
  openDoc,
  restoreDocTabs,
  setUnsavedPrompt,
  parentPath,
  useFileDocs,
} from "./fileDocs";
import { downloadRemote } from "./downloads";
import { dismissToast, showToast, useToasts } from "./toastBus";
import { exit as processExit } from "@tauri-apps/plugin-process";
import { markAppTeardown } from "./terminalRegistry";
import { SettingsModal } from "./components/SettingsModal";
import { SplashScreen } from "./components/SplashScreen";
import { LangDict, LangProvider, pickT, useT } from "./i18n";
import { currentPlatform, isMacOS, isMobile } from "./platform";
import { armTraceRecording, stopTraceRecording, traceRecordingActive } from "./imeTraceRecorder";
import { MobileKeyBar } from "./components/MobileKeyBar";
import { MobileSheet } from "./components/MobileSheet";
import { OnboardingFlow } from "./components/OnboardingFlow";
import {
  AppSettings,
  loadSettings,
  saveSettings,
  matchesBinding,
  PANEL_MIN_WIDTH,
  PANEL_MAX_WIDTH,
} from "./settings";
import { isOnboarded, setOnboarded } from "./onboarding";
import {
  HostKeyMismatchModal,
  MismatchInfo,
} from "./components/HostKeyMismatchModal";
import {
  FirstContactModal,
  FirstContactInfo,
} from "./components/FirstContactModal";
import {
  PasswordPromptModal,
  PasswordPromptInfo,
} from "./components/PasswordPromptModal";
import { ConnectionErrorModal } from "./components/ConnectionErrorModal";
import { getTerminal, setBroadcastEnabled } from "./terminalRegistry";
import {
  Pane,
  SshConnectError,
  SshHost,
  Tab,
  TerminalSource,
  TmuxSessionInfo,
  collectLeaves,
  findLeaf,
  firstLeafId,
  neighborLeafId,
  removeLeaf,
  setRatioByPath,
  splitLeaf,
} from "./types";
import { newId } from "./ids";
import "./App.css";

/** detached 윈도우는 라벨이 "detached-..."로 시작. 동기적으로 알아야 초기 탭을 안 띄울 수 있음. */
const CURRENT_WINDOW_LABEL = (() => {
  try {
    return getCurrentWindow().label;
  } catch {
    return "main";
  }
})();
const IS_DETACHED_WINDOW = CURRENT_WINDOW_LABEL.startsWith("detached-");
/** 서버 tmux 에이전트 읽기 켬/끔(#203). 기본 켬. */
const SCAN_SERVERS_KEY = "wowterminal.agents.scanServers";
// 편집기(CodeMirror)는 첫 파일 탭을 열 때 불러온다 — 시작 번들을 늘리지 않게(#166).
const FileEditor = lazy(() =>
  import("./components/FileEditor").then((m) => ({ default: m.FileEditor })),
);
const IS_MAC = isMacOS(); // UA가 아니라 실제 OS(#161 — iPad는 Mac UA를 보낸다)

// 세션 복원 (#90): 메인 창은 이전 실행의 탭 레이아웃을 모듈 로드 시 1회 읽는다.
// (detached 창은 백엔드 registry 인계 흐름을 그대로 쓴다.)
const RESTORED_SESSION = IS_DETACHED_WINDOW ? null : loadSessionSnapshot();

interface DetachedInit {
  source: TerminalSource;
  label: string;
  sessionId?: string | null;
  screen?: string | null;
  aiSessionId?: string | null;
}

const STR: LangDict<{
    localShell: string;
    localShellN: (n: number) => string;
    pickHostTitle: string;
    pickHostHint: string;
    dup: (label: string) => string;
    keychainSaveFail: (e: string) => string;
    detachWindowFail: (e: string) => string;
    initDetached: string;
    dropToDetach: string;
    escCancel: string;
    hostExpand: string;
    hostCollapse: string;
    aiExpand: string;
    aiCollapse: string;
    resizeWidth: string;
    aiDone: string;
    aiBlocked: (agent: string) => string;
  }
> = {
  en: {
    localShell: "Local shell",
    localShellN: (n) => `Local shell ${n}`,
    pickHostTitle: "Pick a host to connect",
    pickHostHint: "Tap a host in the list on the left to open an SSH session.",
    dup: (label) => `${label} (copy)`,
    keychainSaveFail: (e) => `Keychain save failed: ${e}`,
    detachWindowFail: (e) => `Failed to open new window: ${e}`,
    initDetached: "Initializing detached window…",
    dropToDetach: "Drop here to detach into a new window",
    escCancel: "ESC: cancel",
    hostExpand: "Expand host panel",
    hostCollapse: "Collapse host panel",
    aiExpand: "Expand AI panel",
    aiCollapse: "Collapse AI panel",
    resizeWidth: "Drag to resize width",
    aiDone: "AI finished — waiting for you",
    aiBlocked: (a) => `${a} is waiting for your answer`,
  },
  ko: {
    localShell: "로컬 셸",
    localShellN: (n) => `로컬 셸 ${n}`,
    pickHostTitle: "접속할 호스트를 선택하세요",
    pickHostHint: "왼쪽 목록에서 호스트를 탭하면 SSH 세션이 열립니다.",
    dup: (label) => `${label} (복제)`,
    keychainSaveFail: (e) => `Keychain 저장 실패: ${e}`,
    detachWindowFail: (e) => `새 창 생성 실패: ${e}`,
    initDetached: "분리된 창 초기화 중…",
    dropToDetach: "여기서 떼면 새 창으로 분리",
    escCancel: "ESC: 취소",
    hostExpand: "호스트 패널 펴기",
    hostCollapse: "호스트 패널 접기",
    aiExpand: "AI 패널 펴기",
    aiCollapse: "AI 패널 접기",
    resizeWidth: "너비 조절 (드래그)",
    aiDone: "AI 작업이 끝났습니다 — 확인해 주세요",
    aiBlocked: (a) => `${a} — 답을 기다리고 있습니다`,
  },
  es: {
    localShell: "Shell local",
    localShellN: (n) => `Shell local ${n}`,
    pickHostTitle: "Pick a host to connect",
    pickHostHint: "Tap a host in the list on the left to open an SSH session.",
    dup: (label) => `${label} (copia)`,
    keychainSaveFail: (e) => `Error al guardar en Keychain: ${e}`,
    detachWindowFail: (e) => `No se pudo abrir la nueva ventana: ${e}`,
    initDetached: "Inicializando ventana separada…",
    dropToDetach: "Suelta aquí para separar en una nueva ventana",
    escCancel: "ESC: cancelar",
    hostExpand: "Expandir panel de hosts",
    hostCollapse: "Contraer panel de hosts",
    aiExpand: "Expandir panel de IA",
    aiCollapse: "Contraer panel de IA",
    resizeWidth: "Arrastra para ajustar el ancho",
    aiDone: "La IA terminó — te espera",
    aiBlocked: (a) => `${a} espera tu respuesta`,
  },
  zh: {
    localShell: "本地终端",
    localShellN: (n) => `本地终端 ${n}`,
    pickHostTitle: "选择要连接的主机",
    pickHostHint: "点按左侧列表中的主机以打开 SSH 会话。",
    dup: (label) => `${label}（副本）`,
    keychainSaveFail: (e) => `Keychain 保存失败：${e}`,
    detachWindowFail: (e) => `无法打开新窗口：${e}`,
    initDetached: "正在初始化分离窗口…",
    dropToDetach: "拖放到此处以分离为新窗口",
    escCancel: "ESC：取消",
    hostExpand: "展开主机面板",
    hostCollapse: "收起主机面板",
    aiExpand: "展开 AI 面板",
    aiCollapse: "收起 AI 面板",
    resizeWidth: "拖动以调整宽度",
    aiDone: "AI 已完成 — 等待你的操作",
    aiBlocked: (a) => `${a} 正在等待你的回答`,
  },
  ja: {
    localShell: "ローカルシェル",
    localShellN: (n) => `ローカルシェル ${n}`,
    pickHostTitle: "接続するホストを選択",
    pickHostHint: "左のリストでホストをタップすると SSH セッションが開きます。",
    dup: (label) => `${label}（コピー）`,
    keychainSaveFail: (e) => `Keychain への保存に失敗しました: ${e}`,
    detachWindowFail: (e) => `新しいウィンドウを開けませんでした: ${e}`,
    initDetached: "分離ウィンドウを初期化中…",
    dropToDetach: "ここにドロップして新しいウィンドウに分離",
    escCancel: "ESC: キャンセル",
    hostExpand: "ホストパネルを開く",
    hostCollapse: "ホストパネルを閉じる",
    aiExpand: "AI パネルを開く",
    aiCollapse: "AI パネルを閉じる",
    resizeWidth: "ドラッグして幅を調整",
    aiDone: "AI の作業が終わりました — 確認してください",
    aiBlocked: (a) => `${a} があなたの回答を待っています`,
  },
  ru: {
    localShell: "Локальная оболочка",
    localShellN: (n) => `Локальная оболочка ${n}`,
    pickHostTitle: "Выберите хост для подключения",
    pickHostHint: "Нажмите хост в списке слева, чтобы открыть SSH-сессию.",
    dup: (label) => `${label} (копия)`,
    keychainSaveFail: (e) => `Не удалось сохранить в Keychain: ${e}`,
    detachWindowFail: (e) => `Не удалось открыть новое окно: ${e}`,
    initDetached: "Инициализация отдельного окна…",
    dropToDetach: "Отпустите здесь, чтобы открепить в новое окно",
    escCancel: "ESC: отмена",
    hostExpand: "Развернуть панель хостов",
    hostCollapse: "Свернуть панель хостов",
    aiExpand: "Развернуть панель ИИ",
    aiCollapse: "Свернуть панель ИИ",
    resizeWidth: "Перетащите, чтобы изменить ширину",
    aiDone: "ИИ закончил — ждёт вас",
    aiBlocked: (a) => `${a} ждёт вашего ответа`,
  },
  fr: {
    localShell: "Shell local",
    localShellN: (n) => `Shell local ${n}`,
    pickHostTitle: "Pick a host to connect",
    pickHostHint: "Tap a host in the list on the left to open an SSH session.",
    dup: (label) => `${label} (copie)`,
    keychainSaveFail: (e) => `Échec de l'enregistrement dans Keychain : ${e}`,
    detachWindowFail: (e) => `Impossible d'ouvrir la nouvelle fenêtre : ${e}`,
    initDetached: "Initialisation de la fenêtre détachée…",
    dropToDetach: "Déposez ici pour détacher dans une nouvelle fenêtre",
    escCancel: "ESC : annuler",
    hostExpand: "Développer le panneau des hôtes",
    hostCollapse: "Réduire le panneau des hôtes",
    aiExpand: "Développer le panneau IA",
    aiCollapse: "Réduire le panneau IA",
    resizeWidth: "Faites glisser pour ajuster la largeur",
    aiDone: "L'IA a terminé — elle vous attend",
    aiBlocked: (a) => `${a} attend votre réponse`,
  },
  de: {
    localShell: "Lokale Shell",
    localShellN: (n) => `Lokale Shell ${n}`,
    pickHostTitle: "Pick a host to connect",
    pickHostHint: "Tap a host in the list on the left to open an SSH session.",
    dup: (label) => `${label} (Kopie)`,
    keychainSaveFail: (e) => `Speichern im Keychain fehlgeschlagen: ${e}`,
    detachWindowFail: (e) => `Neues Fenster konnte nicht geöffnet werden: ${e}`,
    initDetached: "Abgetrenntes Fenster wird initialisiert…",
    dropToDetach: "Hier ablegen, um in ein neues Fenster abzutrennen",
    escCancel: "ESC: abbrechen",
    hostExpand: "Host-Panel ausklappen",
    hostCollapse: "Host-Panel einklappen",
    aiExpand: "KI-Panel ausklappen",
    aiCollapse: "KI-Panel einklappen",
    resizeWidth: "Zum Anpassen der Breite ziehen",
    aiDone: "KI ist fertig — wartet auf dich",
    aiBlocked: (a) => `${a} wartet auf deine Antwort`,
  },
  vi: {
    localShell: "Shell cục bộ",
    localShellN: (n) => `Shell cục bộ ${n}`,
    pickHostTitle: "Pick a host to connect",
    pickHostHint: "Tap a host in the list on the left to open an SSH session.",
    dup: (label) => `${label} (bản sao)`,
    keychainSaveFail: (e) => `Lưu vào Keychain thất bại: ${e}`,
    detachWindowFail: (e) => `Không thể mở cửa sổ mới: ${e}`,
    initDetached: "Đang khởi tạo cửa sổ tách rời…",
    dropToDetach: "Thả vào đây để tách thành cửa sổ mới",
    escCancel: "ESC: hủy",
    hostExpand: "Mở rộng bảng host",
    hostCollapse: "Thu gọn bảng host",
    aiExpand: "Mở rộng bảng AI",
    aiCollapse: "Thu gọn bảng AI",
    resizeWidth: "Kéo để chỉnh chiều rộng",
    aiDone: "AI đã xong — đang chờ bạn",
    aiBlocked: (a) => `${a} đang chờ bạn trả lời`,
  },
  id: {
    localShell: "Shell lokal",
    localShellN: (n) => `Shell lokal ${n}`,
    pickHostTitle: "Pick a host to connect",
    pickHostHint: "Tap a host in the list on the left to open an SSH session.",
    dup: (label) => `${label} (salinan)`,
    keychainSaveFail: (e) => `Gagal menyimpan ke Keychain: ${e}`,
    detachWindowFail: (e) => `Gagal membuka jendela baru: ${e}`,
    initDetached: "Menginisialisasi jendela terpisah…",
    dropToDetach: "Lepaskan di sini untuk memisahkan ke jendela baru",
    escCancel: "ESC: batal",
    hostExpand: "Perluas panel host",
    hostCollapse: "Ciutkan panel host",
    aiExpand: "Perluas panel AI",
    aiCollapse: "Ciutkan panel AI",
    resizeWidth: "Seret untuk mengubah lebar",
    aiDone: "AI selesai — menunggu Anda",
    aiBlocked: (a) => `${a} menunggu jawaban Anda`,
  },
  hi: {
    localShell: "लोकल शेल",
    localShellN: (n) => `लोकल शेल ${n}`,
    pickHostTitle: "कनेक्ट करने के लिए होस्ट चुनें",
    pickHostHint: "SSH सत्र खोलने के लिए बाईं सूची में किसी होस्ट पर टैप करें।",
    dup: (label) => `${label} (प्रतिलिपि)`,
    keychainSaveFail: (e) => `Keychain में सहेजना विफल: ${e}`,
    detachWindowFail: (e) => `नई विंडो खोलने में विफल: ${e}`,
    initDetached: "अलग की गई विंडो प्रारंभ हो रही है…",
    dropToDetach: "नई विंडो में अलग करने के लिए यहाँ छोड़ें",
    escCancel: "ESC: रद्द करें",
    hostExpand: "होस्ट पैनल विस्तृत करें",
    hostCollapse: "होस्ट पैनल संक्षिप्त करें",
    aiExpand: "AI पैनल विस्तृत करें",
    aiCollapse: "AI पैनल संक्षिप्त करें",
    resizeWidth: "चौड़ाई बदलने के लिए खींचें",
    aiDone: "AI ने काम पूरा किया — आपकी प्रतीक्षा है",
    aiBlocked: (a) => `${a} आपके जवाब की प्रतीक्षा कर रहा है`,
  },
};

// 좌/우 패널 너비 조절용 구분선 (#21). 좌우 분할 divider와 동일 룩 + 접기 버튼을 얹는다.
const panelDividerStyle: CSSProperties = {
  position: "relative",
  flex: "0 0 4px",
  background: "#0a0a10",
  cursor: "col-resize",
  userSelect: "none",
};

const dividerToggleStyle: CSSProperties = {
  position: "absolute",
  top: "50%",
  left: "50%",
  transform: "translate(-50%, -50%)",
  width: 16,
  height: 44,
  borderRadius: 8,
  border: "1px solid #2a3a4a",
  background: "#202a38",
  color: "#9cf",
  cursor: "pointer",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  fontSize: 12,
  padding: 0,
  zIndex: 5,
};

// 모바일 툴바의 호스트/AI 토글 버튼 (#114).
const mobileTabBtn: CSSProperties = {
  flex: 1,
  height: 36,
  border: "1px solid #2f2f38",
  borderRadius: 8,
  background: "#202028",
  color: "#cdd3da",
  fontSize: 14,
  cursor: "pointer",
  userSelect: "none",
  WebkitUserSelect: "none",
  touchAction: "manipulation",
};

const mobileTabBtnOn: CSSProperties = {
  background: "#0a5380",
  borderColor: "#4a9eff",
  color: "#fff",
};

const collapsedHandleStyle: CSSProperties = {
  flexShrink: 0,
  width: 14,
  border: "none",
  background: "#202028",
  color: "#9aa",
  cursor: "pointer",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  fontSize: 13,
  padding: 0,
};

/**
 * 패널과 터미널 사이의 경계 (#21).
 * - 펴진 상태: 너비 조절 구분선 + 중앙에 접기 화살표 버튼.
 * - 접힌 상태: 화면 가장자리의 얇은 펴기 핸들(화살표).
 * 화살표는 패널이 움직이는 방향을 가리킨다(host 접기=‹, ai 접기=›).
 */
function PanelEdge({
  side,
  collapsed,
  onToggle,
  onResizeStart,
}: {
  side: "host" | "ai";
  collapsed: boolean;
  onToggle: () => void;
  onResizeStart: (e: React.MouseEvent) => void;
}) {
  const t = useT(STR);
  const arrow = collapsed
    ? side === "host"
      ? "›"
      : "‹"
    : side === "host"
      ? "‹"
      : "›";
  if (collapsed) {
    return (
      <button
        onClick={onToggle}
        title={side === "host" ? t.hostExpand : t.aiExpand}
        style={{
          ...collapsedHandleStyle,
          [side === "host" ? "borderRight" : "borderLeft"]: "1px solid #111",
        }}
      >
        {arrow}
      </button>
    );
  }
  return (
    <div
      onMouseDown={onResizeStart}
      style={panelDividerStyle}
      title={t.resizeWidth}
    >
      <button
        onMouseDown={(e) => e.stopPropagation()}
        onClick={onToggle}
        title={side === "host" ? t.hostCollapse : t.aiCollapse}
        style={dividerToggleStyle}
      >
        {arrow}
      </button>
    </div>
  );
}

function makeLocalTab(label: string): Tab {
  const leafId = newId();
  return {
    id: newId(),
    label,
    root: { kind: "leaf", id: leafId, source: { kind: "local" } },
    focusedPaneId: leafId,
  };
}

function makeSshTab(hostId: string, label: string): Tab {
  const leafId = newId();
  return {
    id: newId(),
    label,
    root: { kind: "leaf", id: leafId, source: { kind: "ssh", hostId } },
    focusedPaneId: leafId,
  };
}

/** root의 모든 leaf id를 재발급해 복제. PTY/SSH 세션이 새로 spawn되도록. */
function cloneRootWithNewIds(root: Pane): Pane {
  if (root.kind === "leaf") {
    return { kind: "leaf", id: newId(), source: root.source };
  }
  return {
    ...root,
    first: cloneRootWithNewIds(root.first),
    second: cloneRootWithNewIds(root.second),
  };
}

// 명령 팔레트(⌘K) 라벨.
const PAL_STR: LangDict<{
  placeholder: string;
  noResults: string;
  newLocalTab: string;
  settings: string;
  openFiles: string;
  connect: string;
  run: string;
  snippet: string;
  dashboard: string;
  portForward: string;
  tmuxSessions: string;
  recordTrace: string;
  stopTrace: string;
}> = {
  en: { placeholder: "Type a command, host, or recent command…", noResults: "No results", newLocalTab: "New local tab", settings: "Settings", openFiles: "Open file browser", connect: "Connect", run: "run", snippet: "snippet", dashboard: "Session dashboard", portForward: "Port forwarding", tmuxSessions: "tmux sessions", recordTrace: "Record input trace (new tab)", stopTrace: "Stop input trace and save" },
  ko: { placeholder: "명령·호스트·최근 명령 입력…", noResults: "결과 없음", newLocalTab: "새 로컬 탭", settings: "설정", openFiles: "파일 브라우저 열기", connect: "접속", run: "실행", snippet: "스니펫", dashboard: "세션 대시보드", portForward: "포트 포워딩", tmuxSessions: "tmux 세션", recordTrace: "입력 트레이스 녹화 (새 탭)", stopTrace: "입력 트레이스 중지 및 저장" },
  es: { placeholder: "Escribe un comando, host o comando reciente…", noResults: "Sin resultados", newLocalTab: "Nueva pestaña local", settings: "Configuración", openFiles: "Abrir explorador de archivos", connect: "Conectar", run: "ejecutar", snippet: "fragmento", dashboard: "Panel de sesiones", portForward: "Reenvío de puertos", tmuxSessions: "Sesiones tmux", recordTrace: "Grabar traza de entrada (nueva pestaña)", stopTrace: "Detener traza de entrada y guardar" },
  zh: { placeholder: "输入命令、主机或最近命令…", noResults: "无结果", newLocalTab: "新建本地标签页", settings: "设置", openFiles: "打开文件浏览器", connect: "连接", run: "运行", snippet: "片段", dashboard: "会话仪表板", portForward: "端口转发", tmuxSessions: "tmux 会话", recordTrace: "录制输入轨迹（新标签页）", stopTrace: "停止输入轨迹并保存" },
  ja: { placeholder: "コマンド・ホスト・最近のコマンドを入力…", noResults: "結果なし", newLocalTab: "新しいローカルタブ", settings: "設定", openFiles: "ファイルブラウザを開く", connect: "接続", run: "実行", snippet: "スニペット", dashboard: "セッションダッシュボード", portForward: "ポート転送", tmuxSessions: "tmux セッション", recordTrace: "入力トレースを記録（新しいタブ）", stopTrace: "入力トレースを停止して保存" },
  ru: { placeholder: "Введите команду, хост или недавнюю команду…", noResults: "Нет результатов", newLocalTab: "Новая локальная вкладка", settings: "Настройки", openFiles: "Открыть файловый браузер", connect: "Подключиться", run: "выполнить", snippet: "сниппет", dashboard: "Панель сессий", portForward: "Проброс портов", tmuxSessions: "Сессии tmux", recordTrace: "Записать трассу ввода (новая вкладка)", stopTrace: "Остановить трассу ввода и сохранить" },
  fr: { placeholder: "Tapez une commande, un hôte ou une commande récente…", noResults: "Aucun résultat", newLocalTab: "Nouvel onglet local", settings: "Paramètres", openFiles: "Ouvrir l'explorateur de fichiers", connect: "Se connecter", run: "exécuter", snippet: "extrait", dashboard: "Tableau de bord des sessions", portForward: "Redirection de ports", tmuxSessions: "Sessions tmux", recordTrace: "Enregistrer une trace de saisie (nouvel onglet)", stopTrace: "Arrêter la trace de saisie et enregistrer" },
  de: { placeholder: "Befehl, Host oder letzten Befehl eingeben…", noResults: "Keine Ergebnisse", newLocalTab: "Neuer lokaler Tab", settings: "Einstellungen", openFiles: "Dateibrowser öffnen", connect: "Verbinden", run: "ausführen", snippet: "Snippet", dashboard: "Sitzungs-Dashboard", portForward: "Portweiterleitung", tmuxSessions: "tmux-Sitzungen", recordTrace: "Eingabe-Trace aufzeichnen (neuer Tab)", stopTrace: "Eingabe-Trace beenden und speichern" },
  vi: { placeholder: "Nhập lệnh, máy chủ hoặc lệnh gần đây…", noResults: "Không có kết quả", newLocalTab: "Tab cục bộ mới", settings: "Cài đặt", openFiles: "Mở trình duyệt tệp", connect: "Kết nối", run: "chạy", snippet: "đoạn mã", dashboard: "Bảng điều khiển phiên", portForward: "Chuyển tiếp cổng", tmuxSessions: "Phiên tmux", recordTrace: "Ghi vết nhập liệu (tab mới)", stopTrace: "Dừng ghi vết nhập liệu và lưu" },
  id: { placeholder: "Ketik perintah, host, atau perintah terbaru…", noResults: "Tidak ada hasil", newLocalTab: "Tab lokal baru", settings: "Pengaturan", openFiles: "Buka penjelajah berkas", connect: "Hubungkan", run: "jalankan", snippet: "cuplikan", dashboard: "Dasbor sesi", portForward: "Penerusan porta", tmuxSessions: "Sesi tmux", recordTrace: "Rekam jejak input (tab baru)", stopTrace: "Hentikan jejak input dan simpan" },
  hi: { placeholder: "कमांड, होस्ट या हाल की कमांड टाइप करें…", noResults: "कोई परिणाम नहीं", newLocalTab: "नया लोकल टैब", settings: "सेटिंग्स", openFiles: "फ़ाइल ब्राउज़र खोलें", connect: "कनेक्ट करें", run: "चलाएं", snippet: "स्निपेट", dashboard: "सत्र डैशबोर्ड", portForward: "पोर्ट फ़ॉरवर्डिंग", tmuxSessions: "tmux सत्र", recordTrace: "इनपुट ट्रेस रिकॉर्ड करें (नया टैब)", stopTrace: "इनपुट ट्रेस रोकें और सहेजें" },
};

function App() {
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  function updateSettings(s: AppSettings) {
    setSettings(s);
    saveSettings(s);
  }

  const lang = settings.general.language;
  // App은 LangProvider를 자기가 그리므로 useT(문맥)로는 늘 영어가 된다 — 설정 언어로 직접 고른다(#193).
  const tr = pickT(STR, lang);
  const pal = pickT(PAL_STR, lang);
  const [cmdPaletteOpen, setCmdPaletteOpen] = useState(false);
  // #62 세션 대시보드: 열림 여부 + 패널별 명령 통계.
  const [dashboardOpen, setDashboardOpen] = useState(false);
  // #60 포트 포워딩 모달.
  const [portForwardOpen, setPortForwardOpen] = useState(false);
  // #89 tmux 세션 선택 모달.
  const [tmuxPickerOpen, setTmuxPickerOpen] = useState(false);
  const [sessionStats, setSessionStats] = useState<
    Record<
      string,
      { count: number; lastExit: number; lastDurationMs: number; lastAt: number }
    >
  >({});
  // #59 입력 브로드캐스트: 켜면 한 패널 입력이 모든 패널로. 모듈 레지스트리에 동기화.
  const [broadcast, setBroadcast] = useState(false);
  useEffect(() => {
    setBroadcastEnabled(broadcast);
  }, [broadcast]);
  // detached 윈도우는 백엔드 registry에서 source를 받기 전까지 빈 상태로 시작 — 메인은 즉시 로컬셸.
  // 모바일(iOS/Android)은 로컬 셸이 없으므로 기본 로컬 탭을 만들지 않고 빈 상태로 시작한다
  // — 호스트를 탭하면 SSH 탭이 열린다(#114). 데스크탑은 종전대로 로컬 셸 1개로 시작.
  const [tabs, setTabs] = useState<Tab[]>(() =>
    IS_DETACHED_WINDOW
      ? []
      : isMobile
        ? []
        : RESTORED_SESSION?.tabs ?? [makeLocalTab(tr.localShellN(1))],
  );
  const [activeTabId, setActiveTabId] = useState<string | null>(() =>
    IS_DETACHED_WINDOW ? null : RESTORED_SESSION?.activeId ?? tabs[0]?.id ?? null,
  );
  const [bootstrapped, setBootstrapped] = useState<boolean>(!IS_DETACHED_WINDOW);
  // 백그라운드 탭에서 오래 걸린 명령이 끝나면 알림 + 탭 배지 (#55, OSC 133 D).
  const [tabAlerts, setTabAlerts] = useState<Set<string>>(() => new Set());
  // 메인 윈도우 시작 흐름: 스플래시 → (첫 실행이면) 온보딩 → 준비. detached는 바로 준비.
  const [phase, setPhase] = useState<"splash" | "onboarding" | "ready">(() =>
    IS_DETACHED_WINDOW ? "ready" : "splash",
  );
  useEffect(() => {
    if (phase !== "splash") return;
    const t = setTimeout(() => {
      setPhase(isOnboarded() ? "ready" : "onboarding");
    }, 900);
    return () => clearTimeout(t);
  }, [phase]);
  const [retryByLeaf, setRetryByLeaf] = useState<Record<string, number>>({});
  const [passwordByLeaf, setPasswordByLeaf] = useState<Record<string, string>>({});
  /** leaf id → 사용자가 모달에서 "Keychain에 저장"을 체크했는지. 접속 성공 후 처리. */
  const [rememberByLeaf, setRememberByLeaf] = useState<Record<string, boolean>>({});
  const [editingTabId, setEditingTabId] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    tabId: string;
    x: number;
    y: number;
  } | null>(null);
  // 탭 드래그 분리 (pointer 기반 — WKWebView HTML5 DnD 불안정).
  const [drag, setDrag] = useState<{ tabId: string; active: boolean } | null>(null);
  // leaf id → spawn된 sessionId (세션 인계 시 조회).
  const sessionByLeaf = useRef<Record<string, string>>({});
  // leaf가 붙어 있는(우리가 붙인) tmux 세션 이름 — 세션 복원 스냅샷에 저장 (#89/#90).
  const tmuxByLeaf = useRef<Record<string, string>>({});
  // 복원된 leaf가 세션 시작 후 attach해야 할 tmux 세션 (#90). onSession에서 소비.
  const initTmuxByLeaf = useRef<Record<string, string>>(
    RESTORED_SESSION?.initTmux ?? {},
  );
  // (#153) 복원 스냅샷이 기억한 이전 실행의 세션 id (leafId → sessionId).
  // Terminal이 spawn 시 attach 힌트로 넘겨, 데몬에 살아있으면 그 세션에 다시 붙는다.
  const initAttachByLeaf = useRef<Record<string, string>>(
    RESTORED_SESSION?.initAttach ?? {},
  );
  // 접속 후 시작 명령을 이미 보낸 leaf (#191) — 재접속 때 다시 보내지 않는다.
  const startupSentByLeaf = useRef<Record<string, true>>({});
  // (#203) 새 탭이 시작되면 보낼 것 — 서버 tmux 세션에 붙기, 에이전트 띄우기(서버 tmux 새 세션·로컬).
  const pendingStartByLeaf = useRef<
    Record<string, { attach: string } | { ssh: string; name: string } | { local: string }>
  >({});
  // leaf id → attach할 기존 sessionId (분리 윈도우 부트스트랩).
  const [attachSessionByLeaf, setAttachSessionByLeaf] = useState<Record<string, string>>({});
  const [attachScreenByLeaf, setAttachScreenByLeaf] = useState<Record<string, string>>({});
  // 탭별 활성 AI 대화 세션 id (분리 시 새 창에 인계). AIPanel.onActiveSession이 채움.
  const aiSessionByTab = useRef<Record<string, string | null>>({});
  const [attachAiByTab, setAttachAiByTab] = useState<Record<string, string>>({});
  const [fileBrowser, setFileBrowser] = useState<{
    hostId: string;
    hostLabel: string;
    initialRemotePath?: string;
  } | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  // UI 글꼴(호스트 목록·AI 패널 등)을 body에 적용 — 모든 UI가 상속. 터미널은 xterm 자체 폰트 사용.
  useEffect(() => {
    document.body.style.fontFamily = settings.general.uiFont;
  }, [settings.general.uiFont]);
  // 좌/우 패널 토글 + 너비 리사이즈 (#21). 상태는 settings.layout에 영속화.
  const layout = settings.layout;
  const layoutRowRef = useRef<HTMLDivElement>(null);
  // 모바일 슬라이드오버 시트 — 한 번에 하나만. 첫 실행 시 호스트 목록을 띄워 바로 접속 유도.
  // 데스크탑의 layout.showHostPanel/showAiPanel(고정 컬럼)과는 분리해서 관리한다(#114).
  const [mobilePanel, setMobilePanel] = useState<"host" | "ai" | null>(
    isMobile ? "host" : null,
  );
  // ---- 파일 패널·편집 탭 (#166) — 메인 데스크탑 창에서만(분리 창·모바일은 다음 단계) ----
  const FILES_ENABLED = !isMobile && !IS_DETACHED_WINDOW;
  const [leftMode, setLeftModeState] = useState<LeftMode>(() =>
    FILES_ENABLED ? loadLeftMode() : "servers",
  );
  const setLeftMode = (m: LeftMode) => {
    setLeftModeState(m);
    saveLeftMode(m);
  };
  const fileDocs = useFileDocs();
  /** 활성 파일 탭. null이면 터미널 탭(activeTabId)이 보인다. */
  const [activeFileId, setActiveFileId] = useState<string | null>(null);
  const [unsavedAsk, setUnsavedAsk] = useState<{
    docs: FileDoc[];
    reason: UnsavedReason;
    resolve: (c: UnsavedChoice) => void;
  } | null>(null);
  const toasts = useToasts();
  // 함수형 업데이트로 최신 settings 기준 토글(단축키 핸들러의 stale 클로저에도 안전).
  function toggleHostPanel() {
    setSettings((prev) => {
      const next = {
        ...prev,
        layout: { ...prev.layout, showHostPanel: !prev.layout.showHostPanel },
      };
      saveSettings(next);
      return next;
    });
  }
  function toggleAiPanel() {
    setSettings((prev) => {
      const next = {
        ...prev,
        layout: { ...prev.layout, showAiPanel: !prev.layout.showAiPanel },
      };
      saveSettings(next);
      return next;
    });
  }
  function startPanelResize(side: "host" | "ai", e: React.MouseEvent) {
    e.preventDefault();
    const rect = layoutRowRef.current?.getBoundingClientRect();
    if (!rect) return;
    const clamp = (w: number) =>
      Math.max(PANEL_MIN_WIDTH, Math.min(PANEL_MAX_WIDTH, w));
    const onMove = (ev: MouseEvent) => {
      const w =
        side === "host"
          ? clamp(ev.clientX - rect.left)
          : clamp(rect.right - ev.clientX);
      setSettings((prev) => ({
        ...prev,
        layout: {
          ...prev.layout,
          [side === "host" ? "hostPanelWidth" : "aiPanelWidth"]: w,
        },
      }));
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      // 드래그 종료 시 최신 상태를 localStorage에 영속화.
      setSettings((prev) => {
        saveSettings(prev);
        return prev;
      });
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }

  const [hosts, setHosts] = useState<SshHost[]>([]);
  const reloadHosts = useCallback(async () => {
    try {
      const list = await invoke<SshHost[]>("ssh_list_hosts");
      setHosts(list);
    } catch {
      /* HostList가 별도로 에러 표시 */
    }
  }, []);
  useEffect(() => {
    void reloadHosts();
  }, [reloadHosts]);
  // 가져오기(설정) 후 호스트 상태(탭 라벨 등) 즉시 갱신 — SettingsModal이 발행하는 이벤트(#114).
  useEffect(() => {
    const un = listen("wt://data-imported", () => void reloadHosts());
    return () => {
      void un.then((f) => f());
    };
  }, [reloadHosts]);

  // detached 윈도우 부트스트랩: 백엔드 registry에서 source를 받아 첫 탭 구성.
  // StrictMode(dev)는 effect를 두 번 실행하는데, detached_init은 registry에서 항목을
  // 꺼내며 제거하므로 두 번째 호출은 None을 받아 새 세션으로 fallback된다 → 1회 가드.
  const detachedInitRan = useRef(false);
  useEffect(() => {
    if (!IS_DETACHED_WINDOW || detachedInitRan.current) return;
    detachedInitRan.current = true;
    (async () => {
      try {
        const init = await invoke<DetachedInit | null>("detached_init");
        if (init) {
          const tab =
            init.source.kind === "local"
              ? makeLocalTab(init.label)
              : makeSshTab(init.source.hostId, init.label);
          setTabs([tab]);
          setActiveTabId(tab.id);
          // 세션 인계: 받은 sessionId를 첫 leaf에 attach.
          if (init.sessionId && tab.root.kind === "leaf") {
            setAttachSessionByLeaf({ [tab.root.id]: init.sessionId });
            if (init.screen) {
              setAttachScreenByLeaf({ [tab.root.id]: init.screen });
            }
          }
          // AI 대화 인계: 받은 aiSessionId를 이 탭의 AIPanel에 복원시킨다.
          if (init.aiSessionId) {
            setAttachAiByTab({ [tab.id]: init.aiSessionId });
          }
        } else {
          // 라벨이 detached-*인데 registry 항목이 없는 비정상 케이스 — 기본 로컬셸로 폴백.
          const fallback = makeLocalTab(tr.localShellN(1));
          setTabs([fallback]);
          setActiveTabId(fallback.id);
        }
      } catch (e) {
        console.error("detached_init failed", e);
        const fallback = makeLocalTab(tr.localShellN(1));
        setTabs([fallback]);
        setActiveTabId(fallback.id);
      }
      setBootstrapped(true);
    })();
  }, []);

  // 창 합치기 수신: 다른 창이 이 창(targetLabel)으로 탭을 보내면 그 세션을 attach하는 탭 추가.
  useEffect(() => {
    let un: (() => void) | undefined;
    const myLabel = CURRENT_WINDOW_LABEL;
    void listen<{
      targetLabel: string;
      source: TerminalSource;
      label: string;
      sessionId?: string | null;
      aiSessionId?: string | null;
    }>("wt://merge", (event) => {
      const p = event.payload;
      if (p.targetLabel !== myLabel) return;
      const tab =
        p.source.kind === "local"
          ? makeLocalTab(p.label)
          : makeSshTab(p.source.hostId, p.label);
      setTabs((prev) => [...prev, tab]);
      setActiveTabId(tab.id);
      if (p.sessionId && tab.root.kind === "leaf") {
        const leafId = tab.root.id;
        setAttachSessionByLeaf((prev) => ({ ...prev, [leafId]: p.sessionId! }));
      }
      if (p.aiSessionId) {
        setAttachAiByTab((prev) => ({ ...prev, [tab.id]: p.aiSessionId! }));
      }
      setMergeHover(false);
      void getCurrentWindow().setFocus();
    }).then((f) => {
      un = f;
    });
    return () => un?.();
  }, []);

  // 다른 창이 이 창 위로 드래그되는 중이면 드롭 안내 오버레이를 띄운다.
  const [mergeHover, setMergeHover] = useState(false);
  useEffect(() => {
    let un: (() => void) | undefined;
    const me = getCurrentWindow();
    void listen<{ label: string; cx: number; cy: number }>(
      "wt://winpos",
      async (event) => {
        const p = event.payload;
        if (p.label === CURRENT_WINDOW_LABEL) return;
        try {
          const pos = await me.outerPosition();
          const size = await me.outerSize();
          const inside =
            p.cx >= pos.x &&
            p.cx <= pos.x + size.width &&
            p.cy >= pos.y &&
            p.cy <= pos.y + size.height;
          setMergeHover(inside);
        } catch {}
      },
    ).then((f) => {
      un = f;
    });
    return () => un?.();
  }, []);

  // 창 합치기 소스: 어떤 창이든(메인/분리 구분 없음) 이 창을 다른 창 위로 드래그(OS 이동)해
  // 놓으면 그 창에 합쳐진다. onMoved로 이동 감지 → 위치를 다른 창에 알려 드롭 오버레이 표시
  // → 멈추면(release) 타이틀바 지점이 다른 창 영역 안이면 그 창으로 합치고 이 창을 닫는다.
  // (단, 탭이 1개뿐일 때만 창이 닫히고, 여러 개면 활성 탭만 이동.)
  useEffect(() => {
    const me = getCurrentWindow();
    const openedAt = Date.now();
    let settle: ReturnType<typeof setTimeout> | undefined;
    let lastEmit = 0;
    let un: (() => void) | undefined;

    async function titlebarPoint(payload: { x: number; y: number }) {
      const size = await me.outerSize();
      return { cx: payload.x + size.width / 2, cy: payload.y + 16 };
    }

    async function trySettle(cx: number, cy: number) {
      try {
        const wins = await getAllWebviewWindows();
        for (const w of wins) {
          if (w.label === CURRENT_WINDOW_LABEL) continue;
          const pos = await w.outerPosition();
          const size = await w.outerSize();
          if (
            cx >= pos.x &&
            cx <= pos.x + size.width &&
            cy >= pos.y &&
            cy <= pos.y + size.height
          ) {
            await mergeActiveTabInto(w.label);
            return;
          }
        }
      } catch {}
      // 대상 없음 → 다른 창의 오버레이 제거.
      void emit("wt://winpos", {
        label: CURRENT_WINDOW_LABEL,
        cx: -1e9,
        cy: -1e9,
      });
    }

    void me
      .onMoved(async ({ payload }) => {
        if (Date.now() - openedAt < 800) return; // 생성 직후 위치잡기 무시
        const { cx, cy } = await titlebarPoint(payload);
        const now = Date.now();
        if (now - lastEmit > 70) {
          void emit("wt://winpos", { label: CURRENT_WINDOW_LABEL, cx, cy });
          lastEmit = now;
        }
        if (settle) clearTimeout(settle);
        settle = setTimeout(() => void trySettle(cx, cy), 300);
      })
      .then((f) => {
        un = f;
      });
    return () => {
      un?.();
      if (settle) clearTimeout(settle);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabs, activeTabId]);

  const localSeq = useRef(1);

  const labelForHost = useCallback(
    (hostId: string): string => {
      const h = hosts.find((x) => x.id === hostId);
      return h ? h.name : "SSH";
    },
    [hosts],
  );

  const labelForSource = useCallback(
    (source: TerminalSource): string =>
      source.kind === "local" ? tr.localShell : labelForHost(source.hostId),
    [labelForHost],
  );

  // tmux attach 시 탭 라벨에 세션 이름을 표시 (#89) — 원격이 set-titles를 안 켜도 보이게.
  const labelTabForLeaf = useCallback(
    (leafId: string, session: string) => {
      setTabs((prev) =>
        prev.map((tab) => {
          const leaf = findLeaf(tab.root, leafId);
          if (!leaf || leaf.kind !== "leaf") return tab;
          const next = `${session} · ${labelForSource(leaf.source)}`.slice(0, 32);
          return tab.label === next ? tab : { ...tab, label: next };
        }),
      );
    },
    [labelForSource],
  );
  /** tmux를 떠난 leaf의 탭 라벨을 기본 라벨로 되돌린다 (#202). 셸이 제목을 보내면 그걸로 바뀐다. */
  const unlabelTabForLeaf = useCallback(
    (leafId: string) => {
      setTabs((prev) =>
        prev.map((tab) => {
          const leaf = findLeaf(tab.root, leafId);
          if (!leaf || leaf.kind !== "leaf") return tab;
          const next = labelForSource(leaf.source);
          return tab.label === next ? tab : { ...tab, label: next };
        }),
      );
    },
    [labelForSource],
  );

  // 복원된 leaf의 tmux 재attach (#90). 반드시 leaf가 **보이고 크기가 잡힌 뒤** 호출해야
  // 한다 — 숨김(0크기) 상태로 attach하면 tmux가 기본 80x24로 그려 TUI가 줄바꿈된 채 열린다.
  const flushPendingTmux = useCallback(
    (leafId: string) => {
      const pending = initTmuxByLeaf.current[leafId];
      if (!pending || !sessionByLeaf.current[leafId]) return;
      delete initTmuxByLeaf.current[leafId];
      // 복원 attach만 -d(죽은 옛 클라이언트 분리) — 형제 탭은 안 쫓아낸다.
      getTerminal(leafId)?.sendInput(tmuxAttachInput(pending, true));
      tmuxByLeaf.current[leafId] = pending;
      labelTabForLeaf(leafId, pending);
    },
    [labelTabForLeaf],
  );

  // 세션 복원 스냅샷 저장 (#90): 탭 구조가 바뀔 때 + 15초 주기(cwd/tmux 변화 반영).
  useEffect(() => {
    if (IS_DETACHED_WINDOW) return;
    const save = () =>
      saveSessionSnapshot(tabs, activeTabId, {
        getCwd: (leafId) => getTerminal(leafId)?.getCwd() ?? null,
        getTmux: (leafId) =>
          tmuxByLeaf.current[leafId] ?? initTmuxByLeaf.current[leafId] ?? null,
        // (#153) 세션 데몬이 프로세스를 앱 재시작 너머로 살려두므로, 다음 실행에서
        // 재attach할 수 있게 현재 세션 id를 스냅샷에 남긴다.
        getSessionId: (leafId) =>
          sessionByLeaf.current[leafId] ?? initAttachByLeaf.current[leafId] ?? null,
      });
    save();
    const iv = setInterval(save, 15000);
    return () => clearInterval(iv);
  }, [tabs, activeTabId]);

  // hosts가 늦게 도착하면 SSH 탭 라벨 갱신.
  useEffect(() => {
    setTabs((prev) =>
      prev.map((t) => {
        if (t.root.kind !== "leaf") return t;
        if (t.root.source.kind !== "ssh") return t;
        const base = labelForHost(t.root.source.hostId);
        // tmux에 붙은(또는 복원 attach 예약된) 탭은 "세션 · 호스트" 라벨을 유지한다 —
        // 시작 직후 hosts가 도착하면서 복원된 라벨을 호스트 이름으로 덮어쓰던 문제(#90).
        const tmux =
          tmuxByLeaf.current[t.root.id] ?? initTmuxByLeaf.current[t.root.id];
        const label = tmux ? `${tmux} · ${base}`.slice(0, 32) : base;
        return t.label === label ? t : { ...t, label };
      }),
    );
  }, [labelForHost]);

  const activeTab = useMemo(
    () => tabs.find((t) => t.id === activeTabId) ?? null,
    [tabs, activeTabId],
  );

  // #55 긴 명령 완료 알림: 버스(commandBus)로 OSC 133 D를 받아, 백그라운드 탭에서 임계값
  // 이상 걸린 명령이면 데스크톱 알림 + 탭 배지. 최신 tabs/activeTabId는 ref로 읽는다.
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  /**
   * 패널(leaf)의 실제 작업 폴더(#168): 백엔드가 tmux 창 → 전면 프로그램 → 셸 순으로 찾고
   * (로컬 pty_cwd, SSH ssh_remote_cwd), 모르면 셸의 OSC 7, 그것도 없으면 null(홈).
   * tmux 안에서는 OSC 7이 바깥 셸의 옛 폴더일 수 있어 백엔드 조회를 먼저 쓴다.
   * ref만 읽으므로 의존성 없는 effect(드롭 처리)에서도 최신 상태로 동작한다.
   */
  const resolveLeafCwd = useCallback(async (leafId: string): Promise<string | null> => {
    let source: TerminalSource | null = null;
    for (const t of tabsRef.current) {
      const l = findLeaf(t.root, leafId);
      if (l && l.kind === "leaf") {
        source = l.source;
        break;
      }
    }
    // 새 탭은 셸이 뜨기 전일 수 있다 — 세션 id가 생길 때까지 잠깐(최대 3초) 기다린다.
    let sid = sessionByLeaf.current[leafId];
    for (let i = 0; !sid && source && i < 30; i++) {
      await new Promise((r) => setTimeout(r, 100));
      sid = sessionByLeaf.current[leafId];
    }
    let p: string | null = null;
    if (source && sid) {
      p = await invoke<string | null>(source.kind === "ssh" ? "ssh_remote_cwd" : "pty_cwd", {
        sessionId: sid,
      }).catch(() => null);
    }
    return p || getTerminal(leafId)?.getCwd() || null;
  }, []);
  const activeTabIdRef = useRef(activeTabId);
  activeTabIdRef.current = activeTabId;
  // 탭바에서 ←/→로 탭을 전환할 때(#125) 자동 터미널 포커스를 한 번 건너뛰게 하는 플래그.
  const tabKeyNavRef = useRef(false);
  // 입력 자가 테스트 (#95): selftest 플래그로 기동된 경우, 셸이 뜬 뒤 합성 입력
  // 시나리오를 1회 실행한다(영어 타이핑/백스페이스/한글 미러). 플래그는 즉시 소거.
  useEffect(() => {
    if (!bootstrapped || IS_DETACHED_WINDOW) return;
    if (!selfTestRequested()) return;
    clearSelfTest();
    try { localStorage.setItem("wt.selftest.trace", "scheduled;"); } catch { /* */ }
    const t = setTimeout(() => {
      void runInputSelfTest();
    }, 3000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bootstrapped]);

  // 터미널 제목(OSC 0/2) → 탭 라벨 동기화 (#89). tmux(set-titles on)/셸이 제목을 보내면
  // 그 leaf가 속한 탭의 라벨을 갱신하고, 제목이 비면 소스 기본 라벨로 되돌린다.
  useEffect(() => {
    return onTitleChange(({ paneId, title }) => {
      if (!paneId) return;
      // tmux에 붙은(혹은 복원 예약된) leaf의 탭은 "세션 · 호스트" 라벨을 유지한다 —
      // tmux가 attach/detach하며 제목을 저장·복원할 때 빈/옛 제목 이벤트가 흘러와
      // 세션 라벨을 덮어쓰는 것을 막는다(#90).
      if (tmuxByLeaf.current[paneId] ?? initTmuxByLeaf.current[paneId]) return;
      setTabs((prev) =>
        prev.map((tab) => {
          const leaf = findLeaf(tab.root, paneId);
          if (!leaf || leaf.kind !== "leaf") return tab;
          const next = title.trim()
            ? title.trim().slice(0, 32)
            : labelForSource(leaf.source);
          return next === tab.label ? tab : { ...tab, label: next };
        }),
      );
    });
  }, [labelForSource]);

  // (#202) SSH 탭이 붙은 tmux 세션을 화면(상태줄)에서 알아채 기억한다 — `tmux attach`를 직접 입력했거나
  // tmux 안에서 세션을 바꿔도 ⌘⇧K로 고른 것처럼 재접속·재시작 때 그 세션으로 돌아간다. 이름은 서버
  // 세션 목록과 맞을 때만 받는다. tmux를 떠난 표시를 보면 잊는다(다음 재접속에 끌고 들어가지 않게).
  const tmuxChecking = useRef<Record<string, true>>({});
  // 확인하는 사이 상태줄이 또 바뀌었으면(세션을 연달아 바꿈) 끝난 뒤 마지막 것으로 한 번 더 본다.
  const tmuxQueued = useRef<Record<string, string>>({});
  useEffect(() => {
    const handle = ({ paneId, status, left }: { paneId: string; status?: string; left?: true }) => {
      let src: TerminalSource | null = null;
      for (const t of tabsRef.current) {
        const l = findLeaf(t.root, paneId);
        if (l && l.kind === "leaf") {
          src = l.source;
          break;
        }
      }
      if (!src || src.kind !== "ssh") return;
      if (left) {
        delete tmuxQueued.current[paneId];
        const had = tmuxByLeaf.current[paneId] ?? initTmuxByLeaf.current[paneId];
        delete tmuxByLeaf.current[paneId];
        delete initTmuxByLeaf.current[paneId];
        if (had) unlabelTabForLeaf(paneId);
        return;
      }
      if (!status) return;
      const pending = initTmuxByLeaf.current[paneId];
      const known = tmuxByLeaf.current[paneId] ?? pending ?? null;
      if (known && matchTmuxSession(status, [known]) === known) {
        // 이미 그 세션 안이다 — 복원용 attach 예약이 남아 있으면 tmux 안 프로그램에 입력되지 않게 치운다.
        if (pending && !tmuxByLeaf.current[paneId]) tmuxByLeaf.current[paneId] = pending;
        delete initTmuxByLeaf.current[paneId];
        return;
      }
      const sid = sessionByLeaf.current[paneId];
      if (!sid) return;
      if (tmuxChecking.current[paneId]) {
        tmuxQueued.current[paneId] = status;
        return;
      }
      tmuxChecking.current[paneId] = true;
      void resolveTmuxSession(status, known, async () => {
        const list = await invoke<TmuxSessionInfo[] | null>("ssh_tmux_sessions", { sessionId: sid });
        return list ? list.map((s) => s.name) : null;
      })
        .then((name) => {
          if (!name || sessionByLeaf.current[paneId] !== sid) return;
          tmuxByLeaf.current[paneId] = name;
          delete initTmuxByLeaf.current[paneId];
          labelTabForLeaf(paneId, name);
        })
        .finally(() => {
          delete tmuxChecking.current[paneId];
          const next = tmuxQueued.current[paneId];
          delete tmuxQueued.current[paneId];
          if (next !== undefined) handle({ paneId, status: next });
        });
    };
    return onTmuxScreen(handle);
  }, [labelTabForLeaf, unlabelTabForLeaf]);

  useEffect(() => {
    if (IS_DETACHED_WINDOW) return;
    void requestPermission();
    const off = onCommandDone(({ paneId, durationMs, exit }) => {
      if (!paneId) return;
      // 세션 대시보드용 통계는 모든 명령에 대해 누적(#62).
      setSessionStats((prev) => {
        const cur = prev[paneId];
        return {
          ...prev,
          [paneId]: {
            count: (cur?.count ?? 0) + 1,
            lastExit: exit,
            lastDurationMs: durationMs,
            lastAt: Date.now(),
          },
        };
      });
      if (durationMs < 8000) return; // 알림은 8초 이상만(짧은 명령 무시).
      const tab = tabsRef.current.find((t) => findLeaf(t.root, paneId));
      if (!tab) return;
      const foreground = tab.id === activeTabIdRef.current && document.hasFocus();
      if (foreground) return; // 보고 있는 탭이면 알림 안 함.
      setTabAlerts((prev) => new Set(prev).add(tab.id));
      void (async () => {
        let granted = await isPermissionGranted();
        if (!granted) granted = (await requestPermission()) === "granted";
        if (!granted) return;
        const secs =
          durationMs >= 10000
            ? `${Math.round(durationMs / 1000)}s`
            : `${(durationMs / 1000).toFixed(1)}s`;
        sendNotification({
          title: tab.label || "wowTerminal",
          body: `${exit === 0 ? "✓" : "✗"} ${secs}`,
        });
      })();
    });
    return off;
  }, []);

  // AI 에이전트 상태 (#180, #187): Terminal이 화면으로 판정해 버스로 알린다. 탭에는 일하는 중(✻)·
  // 입력 기다림(?) 표시. 앞에 없는 탭에서 끝나면 알림 점 + 데스크톱 알림(긴 명령 완료와 같은 길),
  // 기다리기 시작하면 데스크톱 알림. 왼쪽 패널의 에이전트 목록도 이 상태를 쓴다.
  const [agentPanes, setAgentPanes] = useState<ReadonlyMap<string, PaneAgent>>(() => new Map());
  const agentPanesRef = useRef<ReadonlyMap<string, PaneAgent>>(agentPanes);
  const commitAgentPanes = (next: ReadonlyMap<string, PaneAgent>) => {
    agentPanesRef.current = next;
    setAgentPanes(next);
  };
  const agentTextRef = useRef(tr);
  agentTextRef.current = tr;
  // 패널별 마지막 에이전트 알림 시각 — 프로그램 알림(#189)과 겹치지 않게.
  const agentNotifiedAt = useRef(new Map<string, number>());
  useEffect(() => {
    return onAgentStatus(({ paneId, agent, state, progress = null }) => {
      if (!paneId) return;
      const prev = agentPanesRef.current.get(paneId);
      if (!agent || !state) {
        if (!prev) return;
        const m = new Map(agentPanesRef.current);
        m.delete(paneId);
        commitAgentPanes(m);
        return;
      }
      if (prev && prev.agent === agent && prev.state === state && (prev.progress ?? null) === progress) return;
      const tab = tabsRef.current.find((t) => findLeaf(t.root, paneId));
      const looking = !!tab && tab.id === activeTabIdRef.current && document.hasFocus();
      const finished = prev?.state === "working" && state === "idle";
      const startedWaiting = state === "blocked" && prev?.state !== "blocked";
      const m = new Map(agentPanesRef.current);
      m.set(paneId, {
        agent,
        state,
        since: prev?.state === state ? prev.since : Date.now(),
        // 끝남 = 보지 않는 사이에 일을 마친 것. 다시 일하거나 기다리면 지운다.
        unseen: state === "idle" ? (finished ? !looking : (prev?.unseen ?? false)) : false,
        progress,
      });
      commitAgentPanes(m);
      if (!tab || looking || !(finished || startedWaiting)) return; // 닫힌 패널이거나 보고 있음
      if (finished) setTabAlerts((p) => new Set(p).add(tab.id));
      if (IS_DETACHED_WINDOW) return;
      agentNotifiedAt.current.set(paneId, Date.now());
      const t = agentTextRef.current;
      void (async () => {
        if (!(await isPermissionGranted())) return;
        sendNotification({
          title: tab.label || "wowTerminal",
          body: finished ? t.aiDone : t.aiBlocked(AGENT_NAMES[agent]),
        });
      })();
    });
  }, []);
  // 프로그램이 보낸 알림(OSC 9/777/99)·벨 (#189): 보고 있지 않은 탭이면 알림 점, 알림 글이 있으면
  // 데스크톱 알림. 방금 같은 패널의 에이전트 알림을 보냈으면(같은 일을 두 번 알리지 않게) 건너뛴다.
  useEffect(() => {
    return onPaneNotice(({ paneId, title, body }) => {
      if (!paneId) return;
      const tab = tabsRef.current.find((t) => findLeaf(t.root, paneId));
      if (!tab) return;
      if (tab.id === activeTabIdRef.current && document.hasFocus()) return;
      setTabAlerts((p) => new Set(p).add(tab.id));
      if (!body || IS_DETACHED_WINDOW) return;
      if (Date.now() - (agentNotifiedAt.current.get(paneId) ?? 0) < 5000) return;
      void (async () => {
        if (!(await isPermissionGranted())) return;
        sendNotification({ title: title || tab.label || "wowTerminal", body });
      })();
    });
  }, []);

  // 보고 있는 탭의 "끝남"은 본 것으로 친다(탭 전환·창 포커스).
  useEffect(() => {
    const clearSeen = () => {
      const tab = tabsRef.current.find((t) => t.id === activeTabIdRef.current);
      if (!tab || !document.hasFocus()) return;
      let m: Map<string, PaneAgent> | null = null;
      for (const [id, a] of agentPanesRef.current) {
        if (!a.unseen || !findLeaf(tab.root, id)) continue;
        m ??= new Map(agentPanesRef.current);
        m.set(id, { ...a, unseen: false });
      }
      if (m) commitAgentPanes(m);
    };
    clearSeen();
    window.addEventListener("focus", clearSeen);
    return () => window.removeEventListener("focus", clearSeen);
  }, [activeTabId]);
  const agentTabMarks = useMemo(() => {
    const marks = new Map<string, "working" | "blocked">();
    if (agentPanes.size === 0) return marks;
    for (const t of tabs) {
      for (const [p, a] of agentPanes) {
        if (a.state === "idle" || !findLeaf(t.root, p)) continue;
        if (a.state === "blocked") {
          marks.set(t.id, "blocked");
          break;
        }
        marks.set(t.id, "working");
      }
    }
    return marks;
  }, [tabs, agentPanes]);

  // 업데이트 확인(#188): 켤 때·4시간마다·절전 복귀 뒤. 데스크톱 메인 창만(분리 창은 같은 앱이다).
  useEffect(() => {
    if (isMobile || IS_DETACHED_WINDOW) return;
    return startUpdateChecks();
  }, []);

  // ---- 서버 tmux 에이전트 (#203) ----
  // SSH 탭이 열린 호스트의 모든 tmux 패널을 앱 안 연결(파일 브라우저와 같은 연결)로 몇 초마다 읽어,
  // 탭이 보여 주지 않는 패널의 에이전트도 목록에 올린다. 끄면 읽지 않는다.
  const [scanServers, setScanServersState] = useState(() => {
    try {
      return localStorage.getItem(SCAN_SERVERS_KEY) !== "0";
    } catch {
      return true;
    }
  });
  const setScanServers = (v: boolean) => {
    setScanServersState(v);
    try {
      localStorage.setItem(SCAN_SERVERS_KEY, v ? "1" : "0");
    } catch {
      /* 이번 실행에만 적용 */
    }
  };
  const [serverAgents, setServerAgents] = useState<ReadonlyMap<string, ServerAgent>>(() => new Map());
  const serverAgentsRef = useRef<ReadonlyMap<string, ServerAgent>>(serverAgents);
  const commitServerAgents = (m: ReadonlyMap<string, ServerAgent>) => {
    serverAgentsRef.current = m;
    setServerAgents(m);
  };
  const [scanFailed, setScanFailed] = useState<readonly string[]>([]);
  // 호스트별 마지막으로 본 tmux 세션 이름 전부 — 띄울 때 겹치지 않는 이름을 고른다.
  const serverSessionsRef = useRef(new Map<string, Set<string>>());
  const scanKick = useRef<(() => void) | null>(null);
  const sshHostSig = useMemo(() => {
    const ids = new Set<string>();
    for (const t of tabs) for (const l of collectLeaves(t.root)) if (l.source.kind === "ssh") ids.add(l.source.hostId);
    return [...ids].sort().join("\n");
  }, [tabs]);
  const scanCtx = useRef({ hostIds: [] as string[], hosts, leftMode });
  scanCtx.current = { hostIds: sshHostSig ? sshHostSig.split("\n") : [], hosts, leftMode };
  /** 이 패널을 보여 주는 탭이 있다(그 세션에 붙은 탭의 지금 패널) — 탭 행이 이미 있으니 서버 행은 뺀다. */
  const tabShowsServerPane = (a: ServerAgent) =>
    a.active &&
    tabsRef.current.some((t) =>
      collectLeaves(t.root).some(
        (l) => l.source.kind === "ssh" && l.source.hostId === a.hostId && tmuxByLeaf.current[l.id] === a.session,
      ),
    );
  const tabShowsRef = useRef(tabShowsServerPane);
  tabShowsRef.current = tabShowsServerPane;
  useEffect(() => {
    // 목록이 보이는 데스크톱 메인 창에서만(모바일·분리 창은 에이전트 칸이 없다).
    if (!scanServers || IS_DETACHED_WINDOW || isMobile) {
      commitServerAgents(new Map());
      setScanFailed([]);
      return;
    }
    let stopped = false;
    let running = false;
    let again = false;
    let timer = 0;
    // 실패한 호스트는 점점 길게 쉰다(1분 → 5분 → 15분) — 비밀번호가 틀린 서버에 로그인을 거듭
    // 시도하지 않게.
    const failedAt = new Map<string, { at: number; n: number }>();
    const BACKOFF = [60_000, 5 * 60_000, 15 * 60_000];
    const seen = new Set<string>();
    const notify = (a: ServerAgent | undefined, kind: "finished" | "waiting") => {
      if (!a || tabShowsRef.current(a)) return;
      const host = scanCtx.current.hosts.find((h) => h.id === a.hostId);
      const t = agentTextRef.current;
      void (async () => {
        if (!(await isPermissionGranted())) return;
        sendNotification({
          title: `${a.session} · ${host?.name || host?.host || "SSH"}`,
          body: kind === "finished" ? t.aiDone : t.aiBlocked(AGENT_NAMES[a.agent]),
        });
      })();
    };
    const run = async () => {
      window.clearTimeout(timer);
      if (running) {
        again = true;
        return;
      }
      running = true;
      const { hostIds, hosts: hs } = scanCtx.current;
      let cur = serverAgentsRef.current;
      for (const h of new Set([...cur.values()].map((a) => a.hostId))) if (!hostIds.includes(h)) cur = dropServerHost(cur, h);
      const failed: string[] = [];
      for (const hostId of hostIds) {
        const host = hs.find((x) => x.id === hostId);
        if (!host) continue;
        // 점프 호스트를 거치는 서버는 앱 안 연결로 갈 수 없다(파일 브라우저와 같음).
        const f = failedAt.get(hostId);
        if (host.proxy_jump || (f && Date.now() - f.at < BACKOFF[Math.min(f.n, BACKOFF.length) - 1])) {
          failed.push(hostId);
          cur = dropServerHost(cur, hostId);
          continue;
        }
        try {
          const panes = await invoke<RemotePane[]>("agent_host_scan", { hostId });
          if (stopped) return;
          failedAt.delete(hostId);
          serverSessionsRef.current.set(hostId, new Set(panes.map((p) => p.session)));
          const r = mergeServerScan(cur, hostId, panes, Date.now(), !seen.has(hostId));
          seen.add(hostId);
          cur = r.next;
          if (!IS_DETACHED_WINDOW) for (const ev of r.events) notify(cur.get(ev.key), ev.kind);
        } catch {
          if (stopped) return;
          failedAt.set(hostId, { at: Date.now(), n: (failedAt.get(hostId)?.n ?? 0) + 1 });
          failed.push(hostId);
          cur = dropServerHost(cur, hostId);
        }
      }
      running = false;
      if (stopped) return;
      commitServerAgents(cur);
      setScanFailed((p) => (p.join("\n") === failed.join("\n") ? p : failed));
      const wait = again
        ? 300
        : document.visibilityState !== "visible"
          ? 30_000
          : scanCtx.current.leftMode === "agents"
            ? 5000
            : 15_000;
      again = false;
      timer = window.setTimeout(() => void run(), wait);
    };
    scanKick.current = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void run(), 900);
    };
    void run();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      scanKick.current = null;
    };
  }, [scanServers]);
  // SSH 탭을 새로 열었거나 에이전트 칸을 열면 곧바로 다시 읽는다.
  useEffect(() => {
    scanKick.current?.();
  }, [sshHostSig, leftMode]);

  // 왼쪽 패널 에이전트 목록의 행(#187) — 탭 순서대로, 패널이 있는 것만. 그 뒤에 서버 tmux 행(#203).
  const agentRows: AgentRow[] = useMemo(() => {
    const rows: AgentRow[] = [];
    for (const a of serverAgents.values()) {
      if (tabShowsServerPane(a)) continue;
      const key = serverAgentKey(a.hostId, a.pane);
      rows.push({
        agent: a.agent,
        state: a.state,
        since: a.since,
        unseen: a.unseen,
        key,
        paneId: key,
        tabId: "",
        tabLabel: a.window === "0.0" ? a.session : `${a.session}:${a.window}`,
        hostLabel: labelForHost(a.hostId),
        active: false,
        server: { hostId: a.hostId, pane: a.pane, session: a.session, window: a.window, lines: a.lines },
      });
    }
    if (agentPanes.size === 0) return rows;
    for (const tab of tabs) {
      for (const leaf of collectLeaves(tab.root)) {
        const a = agentPanes.get(leaf.id);
        if (!a) continue;
        rows.push({
          ...a,
          paneId: leaf.id,
          tabId: tab.id,
          tabLabel: tab.label,
          hostLabel: leaf.source.kind === "ssh" ? labelForHost(leaf.source.hostId) : null,
          active: tab.id === activeTabId && tab.focusedPaneId === leaf.id,
        });
      }
    }
    return rows;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- tmuxByLeaf는 ref, 서버 읽기마다 다시 계산된다
  }, [tabs, agentPanes, activeTabId, labelForHost, serverAgents]);
  const agentWaiting = useMemo(() => agentRows.filter((r) => r.state === "blocked").length, [agentRows]);
  const jumpToAgent = (tabId: string, paneId: string) => {
    activateTerminalTab(tabId);
    focusPane(tabId, paneId);
    window.setTimeout(() => getTerminal(paneId)?.focus(), 0);
  };

  // ---- 에이전트 지휘판 동작 (#203) ----
  const markServerSeen = (key: string) => {
    const a = serverAgentsRef.current.get(key);
    if (!a?.unseen) return;
    const m = new Map(serverAgentsRef.current);
    m.set(key, { ...a, unseen: false });
    commitServerAgents(m);
  };
  /** 탭 터미널에 키를 하나씩 보낸다 — 한 덩어리로 보내면 프로그램이 한 입력으로 읽을 수 있다. */
  const typeKeys = (paneId: string, keys: MenuKey[]) => {
    const h = getTerminal(paneId);
    if (!h) return;
    keys.forEach((k, i) => window.setTimeout(() => h.sendInput(keyBytes(k)), i * 90));
  };
  const answerAgent = (row: AgentRow, menu: AgentMenu, index: number) => {
    const keys = menuKeys(menu, index);
    if (!keys.length) return;
    if (row.server) {
      markServerSeen(rowKey(row));
      void invoke("agent_host_send", { hostId: row.server.hostId, pane: row.server.pane, keys, text: null })
        .catch(() => {})
        .finally(() => scanKick.current?.());
      return;
    }
    typeKeys(row.paneId, keys);
  };
  /** 지시 보내기 — 붙여넣기(프로그램이 원하면 bracketed paste) 뒤 Enter를 따로. 답을 기다리는 행은
   *  건너뛴다(입력한 글자가 메뉴 키로 읽힌다). */
  const sendToAgents = (targets: AgentRow[], text: string) => {
    let sent = 0;
    let skipped = 0;
    for (const r of targets) {
      if (r.state === "blocked") {
        skipped++;
        continue;
      }
      if (r.server) {
        markServerSeen(rowKey(r));
        void invoke("agent_host_send", { hostId: r.server.hostId, pane: r.server.pane, keys: null, text }).catch(() => {});
        sent++;
        continue;
      }
      const h = getTerminal(r.paneId);
      if (!h) {
        skipped++;
        continue;
      }
      // bracketed paste가 꺼져 있으면 줄바꿈이 줄마다 Enter가 되므로 한 줄로 보낸다.
      if (h.bracketedPaste()) h.paste(text);
      else h.sendInput(text.replace(/\s*[\r\n]+\s*/g, " "));
      window.setTimeout(() => h.sendInput("\r"), 250);
      sent++;
    }
    if (targets.some((r) => r.server)) scanKick.current?.();
    return { sent, skipped };
  };
  /** 행 누르기 — 탭 행은 그 탭·창으로, 서버 행은 그 세션에 붙은 탭으로(없으면 새로 열어 붙는다). */
  const jumpAgent = (row: AgentRow) => {
    if (!row.server) {
      jumpToAgent(row.tabId, row.paneId);
      return;
    }
    const { hostId, pane, session } = row.server;
    markServerSeen(rowKey(row));
    // 그 패널을 세션의 지금 창·패널로 — 붙은 탭에 바로 그 패널이 보인다.
    void invoke("agent_host_focus", { hostId, pane }).catch(() => {});
    for (const t of tabsRef.current) {
      for (const l of collectLeaves(t.root)) {
        if (l.source.kind === "ssh" && l.source.hostId === hostId && tmuxByLeaf.current[l.id] === session) {
          jumpToAgent(t.id, l.id);
          return;
        }
      }
    }
    const tab = makeSshTab(hostId, `${session} · ${labelForHost(hostId)}`);
    pendingStartByLeaf.current[tab.focusedPaneId] = { attach: session };
    setTabs((p) => [...p, tab]);
    activateTerminalTab(tab.id);
  };
  const [launchOpen, setLaunchOpen] = useState(false);
  /** 에이전트 띄우기 — 작업마다 새 탭. 서버는 겹치지 않는 이름의 새 tmux 세션에서. */
  const launchAgents = (tasks: LaunchTask[]) => {
    setLaunchOpen(false);
    const made: Tab[] = [];
    const usedBy = new Map<string, Set<string>>();
    for (const task of tasks) {
      const used = usedBy.get(task.where) ?? new Set(serverSessionsRef.current.get(task.where) ?? []);
      usedBy.set(task.where, used);
      const name = sessionNameFor(task.folder, used);
      used.add(name);
      const line = launchLine(task, name);
      if (task.where === "local") {
        const tab = makeLocalTab(`${AGENT_NAMES[task.agent]} · ${folderBase(task.folder) || "~"}`);
        pendingStartByLeaf.current[tab.focusedPaneId] = { local: localLaunchInput(line) };
        made.push(tab);
      } else {
        const tab = makeSshTab(task.where, `${name} · ${labelForHost(task.where)}`);
        pendingStartByLeaf.current[tab.focusedPaneId] = { ssh: sshLaunchInput(name, line), name };
        made.push(tab);
      }
    }
    if (made.length === 0) return;
    setTabs((p) => [...p, ...made]);
    activateTerminalTab(made[made.length - 1].id);
  };

  // 탭이 활성화되면 그 탭의 알림 배지를 지운다.
  useEffect(() => {
    if (!activeTabId) return;
    setTabAlerts((prev) => {
      if (!prev.has(activeTabId)) return prev;
      const n = new Set(prev);
      n.delete(activeTabId);
      return n;
    });
  }, [activeTabId]);

  // #62 세션 대시보드 행: 모든 탭의 모든 패널을 평탄화 + 세션/통계 결합.
  const dashRows: DashRow[] = useMemo(() => {
    const rows: DashRow[] = [];
    for (const tab of tabs) {
      for (const leaf of collectLeaves(tab.root)) {
        const src = leaf.source;
        const stat = sessionStats[leaf.id];
        rows.push({
          tabId: tab.id,
          tabLabel: tab.label,
          paneId: leaf.id,
          kind: src.kind === "ssh" ? "ssh" : "local",
          hostLabel: src.kind === "ssh" ? labelForHost(src.hostId) : undefined,
          active: !!sessionByLeaf.current[leaf.id],
          isActiveTab: tab.id === activeTabId,
          count: stat?.count ?? 0,
          lastExit: stat?.lastExit,
          lastDurationMs: stat?.lastDurationMs,
          lastAt: stat?.lastAt,
        });
      }
    }
    return rows;
  }, [tabs, sessionStats, activeTabId, labelForHost]);

  // 입력 트레이스 저장(#158): 녹화를 끝내고 JSON을 사용자가 고른 위치에 쓴다. 이 파일을
  // src/test/fixtures/ime/에 넣으면 리플레이 테스트가 된다(입력 내용이 담기므로 자동 전송 없음).
  async function saveInputTrace() {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const trace = stopTraceRecording(
      `recorded ${stamp}`,
      `${navigator.platform} / wowTerminal ${__APP_VERSION__} — add OS version and input method`,
    );
    if (!trace) return;
    const json = JSON.stringify(trace, null, 2) + "\n";
    try {
      const path = await save({
        defaultPath: `ime-trace-${stamp}.json`,
        filters: [{ name: "JSON", extensions: ["json"] }],
      });
      if (!path) return;
      if (isMobile) await writeTextFile(path, json);
      else await invoke("local_write_text", { path, content: json });
    } catch (e) {
      void message(String(e), { kind: "error" });
    }
  }

  // #57 명령 팔레트 아이템: 액션 + 호스트 접속 + 최근 명령(활성 터미널에 입력).
  const paletteItems: PaletteItem[] = useMemo(() => {
    const out: PaletteItem[] = [
      { id: "act-newlocal", label: pal.newLocalTab, action: newLocalTab },
      { id: "act-dashboard", label: pal.dashboard, action: () => setDashboardOpen(true) },
      { id: "act-portforward", label: pal.portForward, action: () => setPortForwardOpen(true) },
      { id: "act-tmux", label: pal.tmuxSessions, action: () => setTmuxPickerOpen(true) },
      { id: "act-settings", label: pal.settings, action: () => setShowSettings(true) },
      // 입력 트레이스 녹화(#158) — IME 회귀 테스트 픽스처를 실기기에서 만든다.
      traceRecordingActive()
        ? { id: "act-trace-stop", label: pal.stopTrace, action: () => void saveInputTrace() }
        : {
            id: "act-trace-rec",
            label: pal.recordTrace,
            action: () => {
              armTraceRecording();
              newLocalTab();
            },
          },
    ];
    for (const h of hosts) {
      out.push({
        id: `host-${h.id}`,
        label: `${pal.connect}: ${h.name}`,
        hint: `${h.user}@${h.host}:${h.port}`,
        action: () => newSshTab(h.id),
      });
    }
    const focused = activeTab?.focusedPaneId;
    if (focused) {
      for (const sn of loadSnippets()) {
        out.push({
          id: `snip-${sn.id}`,
          label: `${pal.snippet}: ${sn.name}`,
          hint: sn.command,
          action: () => getTerminal(focused)?.sendInput(sn.command),
        });
      }
      const recent = [...getHistory()].reverse().slice(0, 30);
      for (let i = 0; i < recent.length; i++) {
        const cmd = recent[i];
        out.push({
          id: `cmd-${i}`,
          label: cmd,
          hint: pal.run,
          action: () => getTerminal(focused)?.sendInput(cmd),
        });
      }
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hosts, pal, activeTab, cmdPaletteOpen]);

  // 탭 활성화/전환 시 활성 탭의 모든 leaf를 다시 fit (xterm은 display:none에서 0 크기라
  // 표시될 때 재계산이 필요). 등록 직후 동작하도록 rAF로 지연.
  // 동시에 포커스된 leaf 터미널에 키보드 포커스를 줘, Ctrl+Tab/Ctrl+숫자로 탭을 바꾸면
  // 화면을 클릭하지 않아도 바로 입력되게 한다.
  useEffect(() => {
    if (!activeTab) return;
    const ids = collectLeaves(activeTab.root).map((l) => l.id);
    const focusId = activeTab.focusedPaneId ?? ids[0];
    const raf = requestAnimationFrame(() => {
      ids.forEach((id) => getTerminal(id)?.fit());
      // 탭바에서 ←/→로 전환 중이면(#125) 터미널로 포커스를 옮기지 않는다 — 포커스가 탭에
      // 머물러야 연속으로 화살표 네비가 된다. 그 외(클릭/⌘Tab 등)엔 평소대로 터미널 포커스.
      if (tabKeyNavRef.current) tabKeyNavRef.current = false;
      else getTerminal(focusId)?.focus();
    });
    // 복원 tmux attach (#90): 숨김 상태로 spawn된 leaf는 탭이 보이고 fit/resize가
    // PTY에 전달된 뒤 attach해야 tmux가 실제 크기로 그린다. fit 직후 잠깐 띄워 전송.
    const tmr = setTimeout(() => {
      ids.forEach((id) => flushPendingTmux(id));
    }, 200);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(tmr);
    };
  }, [activeTabId, activeTab, flushPendingTmux]);
  const focusedLeaf = useMemo(() => {
    if (!activeTab) return null;
    const leaf = findLeaf(activeTab.root, activeTab.focusedPaneId);
    return leaf && leaf.kind === "leaf" ? leaf : null;
  }, [activeTab]);
  const focusedSource: TerminalSource | null = focusedLeaf
    ? focusedLeaf.source
    : null;
  const activeHostId =
    focusedSource && focusedSource.kind === "ssh" ? focusedSource.hostId : null;
  const isLocalActive = focusedSource?.kind === "local";

  // 파일 패널이 보여 줄 대상(#168): 터미널 패널마다 따로(트리·기준 폴더). 기준 폴더는 그 패널의
  // 작업 폴더. 파일 탭이 활성이면 같은 호스트일 때 마지막 터미널 패널의 트리를 그대로 두고,
  // 다른 호스트면 그 파일이 있는 폴더에서 연다.
  type FileTarget = { key: string; hostId: string | null; resolveBase: () => Promise<string | null> };
  const activeFileDoc = activeFileId ? fileDocs.find((d) => d.id === activeFileId) ?? null : null;
  const lastPaneTargetRef = useRef<FileTarget | null>(null);
  const paneTarget: FileTarget | null = focusedLeaf
    ? {
        key: `pane:${focusedLeaf.id}`,
        hostId: focusedLeaf.source.kind === "ssh" ? focusedLeaf.source.hostId : null,
        resolveBase: () => resolveLeafCwd(focusedLeaf.id),
      }
    : null;
  if (!activeFileDoc && paneTarget) lastPaneTargetRef.current = paneTarget;
  const fileTarget: FileTarget | null = activeFileDoc
    ? lastPaneTargetRef.current && lastPaneTargetRef.current.hostId === activeFileDoc.hostId
      ? lastPaneTargetRef.current
      : {
          key: `file:${activeFileDoc.hostId ?? "local"}`,
          hostId: activeFileDoc.hostId,
          resolveBase: async () => parentPath(activeFileDoc.opened?.real_path ?? activeFileDoc.path),
        }
    : paneTarget;

  function activateFile(id: string) {
    setActiveFileId(id);
    void checkExternal(id);
  }
  function activateTerminalTab(id: string) {
    setActiveFileId(null);
    setActiveTabId(id);
  }
  function openFileTab(hostId: string | null, path: string) {
    activateFile(openDoc(hostId, path));
  }
  /** 파일 탭 닫기 — 저장 안 한 변경이 있으면 묻는다(SC-05 ②). */
  async function closeFileTab(id: string) {
    if (!(await guardUnsaved("close_tab", [id]))) return;
    const list = getDocs();
    const idx = list.findIndex((d) => d.id === id);
    closeDoc(id);
    if (activeFileId === id) {
      const rest = list.filter((d) => d.id !== id);
      const next = rest[Math.min(idx, rest.length - 1)];
      setActiveFileId(next ? next.id : null);
    }
  }
  // 미저장 확인 창 등록, 링크로 연 탭이 기존 탭과 같을 때·일괄 저장이 멈췄을 때 탭 이동.
  useEffect(() => {
    if (!FILES_ENABLED) return;
    setUnsavedPrompt(
      (docs, reason) =>
        new Promise<UnsavedChoice>((resolve) =>
          setUnsavedAsk({
            docs,
            reason,
            resolve: (c) => {
              setUnsavedAsk(null);
              resolve(c);
            },
          }),
        ),
    );
    const un1 = onDocRedirect((from, to) => setActiveFileId((cur) => (cur === from ? to : cur)));
    const un2 = onSaveAllStopped((id) => setActiveFileId(id));
    // 지난 실행의 파일 탭 경로만 복원(내용은 탭을 열 때 서버에서 다시 읽는다).
    restoreDocTabs();
    return () => {
      setUnsavedPrompt(null);
      un1();
      un2();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 창 닫기·종료(⌘Q) 전에 저장 안 한 파일을 확인한다(SC-05 ③). ⌘Q는 기본 메뉴의 종료 항목이
  // 가로챌 수 없어 백엔드가 자체 항목으로 바꾸고 "wt://quit-requested"를 보낸다.
  useEffect(() => {
    if (!FILES_ENABLED) return;
    const me = getCurrentWindow();
    let unClose: (() => void) | undefined;
    let unQuit: (() => void) | undefined;
    let closing = false;
    void me
      .onCloseRequested(async (e) => {
        if (closing || dirtyDocs().length === 0) return;
        e.preventDefault();
        if (await guardUnsaved("close_window")) {
          closing = true;
          await me.destroy();
        }
      })
      .then((f) => (unClose = f));
    void listen("wt://quit-requested", async () => {
      if (!(await guardUnsaved("quit"))) return;
      // 업데이트 재시작과 같이 "앱 종료 중" 표시 — 언마운트 정리가 데몬 세션을 죽이지 않게.
      markAppTeardown();
      await processExit(0);
    }).then((f) => (unQuit = f));
    return () => {
      unClose?.();
      unQuit?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function downloadDocFile(d: FileDoc) {
    if (!d.hostId) return;
    const path = d.opened?.real_path ?? d.path;
    void downloadRemote(d.hostId, path, d.name)
      .then((local) =>
        showToast({
          kind: "ok",
          text: `↓ ${d.name}`,
          action: { label: "📂", run: () => void invoke("reveal_in_file_manager", { path: local }) },
        }),
      )
      .catch((e) => showToast({ kind: "error", text: `${d.name}: ${String(e)}` }));
  }

  // 터미널에 OS 파일 드래그-드롭 → 현재 폴더에 넣기 (#81).
  // 로컬 셸: 현재 cwd로 복사. SSH: 원격 cwd(OSC7로 추적, 모르면 홈)로 SFTP 업로드.
  // 넣은 뒤 결과 경로를 입력란에 삽입해 피드백. 파일 브라우저가 열려 있으면 그쪽이 처리.
  const focusedLeafRef = useRef(focusedLeaf);
  focusedLeafRef.current = focusedLeaf;
  const fileBrowserOpenRef = useRef<boolean>(false);
  fileBrowserOpenRef.current = !!fileBrowser;
  useEffect(() => {
    let un: (() => void) | undefined;
    const notify = (body: string) => {
      void (async () => {
        try {
          if (await isPermissionGranted()) sendNotification({ title: "wowTerminal", body });
        } catch {
          /* noop */
        }
      })();
    };
    const baseName = (p: string) => p.split(/[\\/]/).pop() || p;
    void getCurrentWebview()
      .onDragDropEvent((event) => {
        const p = event.payload;
        if (p.type !== "drop") return;
        if (fileBrowserOpenRef.current) return;
        // 파일 패널 위에 놓은 것은 패널이 그 폴더로 올린다(#166).
        const scale = window.devicePixelRatio || 1;
        if (isOverFilePanel(p.position.x / scale, p.position.y / scale)) return;
        const leaf = focusedLeafRef.current;
        if (!leaf) return;
        if (!getTerminal(leaf.id)) return;
        // 넣을 폴더 = 이 패널의 작업 폴더(#168: tmux 창·실행 중 프로그램·셸, 없으면 OSC 7).
        // 여러 파일을 놓아도 한 번만 조회한다.
        const cwdP = resolveLeafCwd(leaf.id);
        for (const path of p.paths ?? []) {
          const name = baseName(path);
          if (leaf.source.kind === "ssh") {
            // SSH: 원격 작업 폴더로 SFTP 업로드(모르면 "." = 원격 홈).
            const hostId = leaf.source.hostId;
            void (async () => {
              try {
                const remoteDir = (await cwdP) || ".";
                await invoke("sftp_open", { hostId, path: remoteDir });
                // 충돌 창이 없는 경로라 같은 이름은 덮어쓰지 않고 "이름 (1)"로 올린다(#165).
                // 알림의 remotePath가 실제로 올라간 이름이다.
                const remotePath = await invoke<string>("sftp_upload", {
                  hostId,
                  localPath: path,
                  remoteDir,
                  transferId: `wt-drop-${Date.now()}-${Math.floor(Math.random() * 1e6)}`,
                  noClobber: true,
                });
                notify(`⬆ ${name} → ${remotePath}`);
              } catch (e) {
                notify(`✗ ${name}: ${String(e)}`);
              }
            })();
          } else {
            // 로컬: 작업 폴더로 복사. 모르면 알림으로 안내.
            void (async () => {
              const cwd = await cwdP;
              if (!cwd) {
                notify(`✗ ${name}: 현재 폴더를 알 수 없습니다(셸에서 명령을 한 번 실행해 주세요)`);
                return;
              }
              try {
                const dest = await invoke<string>("local_copy_into", {
                  srcPath: path,
                  destDir: cwd,
                });
                notify(`📄 ${name} → ${dest}`);
              } catch (e) {
                notify(`✗ ${name}: ${String(e)}`);
              }
            })();
          }
        }
      })
      .then((f) => {
        un = f;
      });
    return () => un?.();
  }, []);

  const [mismatch, setMismatch] = useState<
    (MismatchInfo & { tabId: string; leafId: string }) | null
  >(null);
  const [firstContact, setFirstContact] = useState<
    (FirstContactInfo & { tabId: string; leafId: string }) | null
  >(null);
  const [passwordPrompt, setPasswordPrompt] = useState<
    (PasswordPromptInfo & { tabId: string; leafId: string }) | null
  >(null);
  const [connError, setConnError] = useState<
    { tabId: string; leafId: string; label: string; message: string } | null
  >(null);

  const showMismatch =
    mismatch && mismatch.tabId === activeTabId ? mismatch : null;
  const showFirstContact =
    firstContact && firstContact.tabId === activeTabId ? firstContact : null;
  const showPasswordPrompt =
    passwordPrompt && passwordPrompt.tabId === activeTabId
      ? passwordPrompt
      : null;
  const showConnError =
    connError && connError.tabId === activeTabId ? connError : null;

  function handleSshError(tabId: string, leafId: string, err: SshConnectError) {
    if (err.kind === "host_key_mismatch") {
      setMismatch({
        tabId,
        leafId,
        host: err.host,
        port: err.port,
        algorithm: err.algorithm,
        stored: err.stored,
        presented: err.presented,
      });
    } else if (err.kind === "first_contact") {
      setFirstContact({
        tabId,
        leafId,
        host: err.host,
        port: err.port,
        algorithm: err.algorithm,
        fingerprint: err.fingerprint,
      });
    } else if (err.kind === "password_required") {
      setPasswordPrompt({
        tabId,
        leafId,
        host: err.host,
        port: err.port,
        user: err.user,
      });
    } else if (err.kind === "other") {
      const tab = tabs.find((t) => t.id === tabId);
      setConnError({
        tabId,
        leafId,
        label: tab?.label ?? "SSH",
        message: err.message,
      });
    }
  }

  function bumpRetry(leafId: string) {
    setRetryByLeaf((prev) => ({ ...prev, [leafId]: (prev[leafId] ?? 0) + 1 }));
  }

  /** SSH 접속 직후 tmux로 다시 들어간다. tmux attach를 보냈으면 true — 터미널은 이때
   *  재접속 폴더 복귀 cd를 보내지 않는다(그 줄이 tmux 안 프로그램에 입력된다, #173). */
  function attachTmuxOnConnect(tabId: string, leafId: string): boolean {
    // tmux 자동 attach (#89): 호스트에 세션 이름이 설정돼 있으면 접속 직후 셸에
    // `tmux new-session -A -s <이름>`을 보낸다. tmux가 attach하며 화면 전체를 다시
    // 그리므로 명령 에코는 곧 지워진다(숨김 주입의 #34/#37 잔상 문제를 피하는 방식).
    {
      const tab0 = tabs.find((t) => t.id === tabId);
      const leaf0 = tab0 ? findLeaf(tab0.root, leafId) : null;
      const src0 = leaf0 && leaf0.kind === "leaf" ? leaf0.source : null;
      // 재접속(#96/#99): 이 pane이 끊기기 전 tmux 세션에 붙어 있었다면(tmuxByLeaf는 attach
      // 성공 시에만 기록되므로, 값이 있다는 것 자체가 재접속이라는 뜻) 그 세션으로 복귀한다.
      // 호스트 자동 attach보다 우선 — 사용자가 실제로 쓰던 세션이 더 구체적이다.
      // -d: 절전으로 죽은 옛 클라이언트를 분리(남겨두면 tmux가 그 폭에 맞춰 좁게 그린다).
      const known = src0?.kind === "ssh" ? tmuxByLeaf.current[leafId] : undefined;
      // (#203) 에이전트 목록에서 연 탭 — 그 tmux 세션에 붙거나, 새 tmux 세션에서 에이전트를 띄운다.
      const start = pendingStartByLeaf.current[leafId];
      if (src0?.kind === "ssh" && start && !("local" in start)) {
        delete pendingStartByLeaf.current[leafId];
        startupSentByLeaf.current[leafId] = true;
        const name = "attach" in start ? start.attach : start.name;
        getTerminal(leafId)?.sendInput("attach" in start ? tmuxAttachInput(start.attach) : start.ssh);
        tmuxByLeaf.current[leafId] = name;
        labelTabForLeaf(leafId, name);
        return true;
      }
      if (src0 && src0.kind === "ssh" && known) {
        getTerminal(leafId)?.sendInput(tmuxAttachInput(known, true));
        return true;
      } else if (src0 && src0.kind === "ssh" && !initTmuxByLeaf.current[leafId]) {
        const hostId0 = src0.hostId;
        const host = hosts.find((h) => h.id === hostId0);
        const name = (host?.tmux_session ?? "").replace(/[^A-Za-z0-9_@-]/g, "");
        // (#191) 시작 명령은 새로 연 세션에서 한 번만 — 복원된 탭(살아 있던 세션에 다시 붙었을 수
        // 있다)과 끊긴 뒤 재접속에는 보내지 않는다. tmux가 있으면 tmux 세션이 새로 생길 때만.
        const fresh = !startupSentByLeaf.current[leafId] && !(leafId in initAttachByLeaf.current);
        const input = connectInput(name, fresh ? (host?.startup_command ?? "") : "");
        if (fresh) startupSentByLeaf.current[leafId] = true;
        if (input) getTerminal(leafId)?.sendInput(input);
        if (name) {
          tmuxByLeaf.current[leafId] = name;
          labelTabForLeaf(leafId, name);
          return true;
        }
      }
    }
    return false;
  }

  /** SSH 접속 성공 시: 사용자가 keychain 저장을 요청했으면 백엔드에 위임. 어느 경우든
   *  메모리에 남은 password와 remember 플래그는 즉시 비운다 (보안). */
  async function handleSshConnected(tabId: string, leafId: string) {
    const pw = passwordByLeaf[leafId];
    const remember = rememberByLeaf[leafId];
    // 항상 클리어 — 한 번 invoke로 전달됐고 더 이상 필요 없음.
    setPasswordByLeaf((prev) => {
      if (!(leafId in prev)) return prev;
      const next = { ...prev };
      delete next[leafId];
      return next;
    });
    setRememberByLeaf((prev) => {
      if (!(leafId in prev)) return prev;
      const next = { ...prev };
      delete next[leafId];
      return next;
    });
    if (!pw || !remember) return;

    const tab = tabs.find((t) => t.id === tabId);
    if (!tab) return;
    const leaf = findLeaf(tab.root, leafId);
    if (!leaf || leaf.kind !== "leaf" || leaf.source.kind !== "ssh") return;
    const hostId = leaf.source.hostId;

    try {
      await invoke("ssh_remember_password", { args: { hostId, password: pw } });
      await reloadHosts();
    } catch (e) {
      console.error("ssh_remember_password failed", e);
      alert(tr.keychainSaveFail(String(e)));
    }
  }

  function newLocalTab() {
    // 모바일은 로컬 셸이 없다 — 새 탭은 호스트 목록에서 SSH 호스트를 탭해 연다(#114).
    if (isMobile) return;
    const n = ++localSeq.current;
    const tab = makeLocalTab(tr.localShellN(n));
    setTabs((prev) => [...prev, tab]);
    setActiveTabId(tab.id);
  }

  function newSshTab(hostId: string) {
    const tab = makeSshTab(hostId, labelForHost(hostId));
    setTabs((prev) => [...prev, tab]);
    setActiveTabId(tab.id);
  }

  function closeTab(id: string) {
    setTabs((prev) => {
      const idx = prev.findIndex((t) => t.id === id);
      if (idx < 0) return prev;
      const next = prev.filter((t) => t.id !== id);
      if (next.length === 0) {
        // 모바일은 빈 상태(호스트 목록 화면)로 둔다 — 로컬 셸 폴백 없음(#114).
        if (isMobile) {
          setActiveTabId(null);
          return [];
        }
        const n = ++localSeq.current;
        const fresh = makeLocalTab(tr.localShellN(n));
        setActiveTabId(fresh.id);
        return [fresh];
      }
      if (id === activeTabId) {
        const newActive = next[Math.min(idx, next.length - 1)];
        setActiveTabId(newActive.id);
      }
      return next;
    });
    if (mismatch?.tabId === id) setMismatch(null);
    if (firstContact?.tabId === id) setFirstContact(null);
  }

  function renameTab(id: string, label: string) {
    setTabs((prev) => prev.map((t) => (t.id === id ? { ...t, label } : t)));
  }

  function duplicateTab(id: string) {
    const orig = tabs.find((t) => t.id === id);
    if (!orig) return;
    const root = cloneRootWithNewIds(orig.root);
    const dup: Tab = {
      id: newId(),
      label: tr.dup(orig.label),
      root,
      focusedPaneId: firstLeafId(root),
    };
    setTabs((prev) => {
      const idx = prev.findIndex((t) => t.id === id);
      const next = [...prev];
      next.splice(idx + 1, 0, dup);
      return next;
    });
    setActiveTabId(dup.id);
  }

  function moveTab(id: string, dir: -1 | 1) {
    setTabs((prev) => {
      const idx = prev.findIndex((t) => t.id === id);
      if (idx < 0) return prev;
      const newIdx = idx + dir;
      if (newIdx < 0 || newIdx >= prev.length) return prev;
      const next = [...prev];
      const [moved] = next.splice(idx, 1);
      next.splice(newIdx, 0, moved);
      return next;
    });
  }

  function closeOthers(id: string) {
    const toCloseIds = tabs.filter((t) => t.id !== id).map((t) => t.id);
    setTabs((prev) => prev.filter((t) => t.id === id));
    setActiveTabId(id);
    if (mismatch && toCloseIds.includes(mismatch.tabId)) setMismatch(null);
    if (firstContact && toCloseIds.includes(firstContact.tabId))
      setFirstContact(null);
  }

  async function detachLeafToNewWindow(
    tabId: string,
    pos?: { x: number; y: number },
  ) {
    const tab = tabs.find((t) => t.id === tabId);
    if (!tab) return;
    const leaf = findLeaf(tab.root, tab.focusedPaneId);
    if (!leaf || leaf.kind !== "leaf") return;
    const source = leaf.source;
    const sourceArg =
      source.kind === "local"
        ? { kind: "local" }
        : { kind: "ssh", hostId: source.hostId };
    // 살아있는 세션이 있으면 인계 — 백엔드가 open_detached_window에서 보호 등록한다.
    const sessionId = sessionByLeaf.current[leaf.id];
    // 분리 직전 화면 스냅샷을 캡처해 새 창에서 복원 (이전 작업 화면 보존).
    const screen = sessionId ? getTerminal(leaf.id)?.serialize() ?? null : null;
    // 이 탭의 AI 대화 세션도 함께 인계 (새 창 AIPanel이 localStorage에서 복원).
    const aiSessionId = aiSessionByTab.current[tab.id] ?? null;
    try {
      await invoke<string>("open_detached_window", {
        source: sourceArg,
        labelHint: tab.label,
        sessionId: sessionId ?? null,
        screen,
        aiSessionId,
        x: pos?.x ?? null,
        y: pos?.y ?? null,
      });
      // 원본 leaf/탭 제거. markSessionDetached 덕분에 cleanup이 kill하지 않음.
      if (tab.root.kind === "leaf") {
        closeTab(tab.id);
      } else {
        closePane(tab.id, leaf.id);
      }
    } catch (e) {
      alert(tr.detachWindowFail(String(e)));
    }
  }

  // 창 합치기: 이 (분리)창의 활성 탭 세션을 targetLabel 창으로 보낸다. 글로벌 이벤트로
  // 세션 정보를 넘기고, 이 창은 탭/창을 닫는다.
  async function mergeActiveTabInto(targetLabel: string) {
    const tab = tabs.find((t) => t.id === activeTabId);
    if (!tab) return;
    const leaf = findLeaf(tab.root, tab.focusedPaneId);
    if (!leaf || leaf.kind !== "leaf") return;
    const source = leaf.source;
    const sessionId = sessionByLeaf.current[leaf.id];
    const aiSessionId = aiSessionByTab.current[tab.id] ?? null;
    try {
      if (sessionId) {
        // 대상 창이 attach할 동안 이 창의 cleanup kill이 세션을 죽이지 않도록 보호 등록.
        await invoke("mark_session_detached", { sessionId, kind: source.kind });
      }
      await emit("wt://merge", {
        targetLabel,
        source:
          source.kind === "local"
            ? { kind: "local" }
            : { kind: "ssh", hostId: source.hostId },
        label: tab.label,
        sessionId: sessionId ?? null,
        aiSessionId,
      });
      if (tabs.length <= 1) {
        await getCurrentWindow().close();
      } else {
        closeTab(tab.id);
      }
    } catch (e) {
      alert(tr.detachWindowFail(String(e)));
    }
  }

  /** 특정 호스트로 향하는 모든 leaf를 로컬셸로 swap (호스트 삭제 직후 호출). */
  function detachHostFromAllTabs(hostId: string) {
    setTabs((prev) =>
      prev.map((t) => {
        const newRoot = swapHostLeavesToLocal(t.root, hostId);
        if (newRoot === t.root) return t;
        // 단일 leaf 탭이 변경된 경우 라벨도 갱신
        if (newRoot.kind === "leaf" && t.root.kind === "leaf") {
          const n = ++localSeq.current;
          return { ...t, root: newRoot, label: tr.localShellN(n) };
        }
        return { ...t, root: newRoot };
      }),
    );
  }

  /** 활성 탭/패널 중 hostId를 가진 leaf의 수. */
  const activeSessionCountForHost = useCallback(
    (hostId: string): number => {
      return tabs.reduce((acc, tab) => {
        return (
          acc +
          collectLeaves(tab.root).filter(
            (l) => l.source.kind === "ssh" && l.source.hostId === hostId,
          ).length
        );
      }, 0);
    },
    [tabs],
  );

  function closeRight(id: string) {
    setTabs((prev) => {
      const idx = prev.findIndex((t) => t.id === id);
      if (idx < 0) return prev;
      const keep = prev.slice(0, idx + 1);
      if (!keep.find((t) => t.id === activeTabId)) {
        setActiveTabId(id);
      }
      return keep;
    });
  }

  // --- 단일 클릭/로컬 클릭: 활성 탭의 focused leaf source 변경 -------------

  function selectLocalForActive() {
    if (!activeTab || !focusedLeaf) return;
    if (focusedLeaf.source.kind === "local") return;
    const leafId = focusedLeaf.id;
    const n = ++localSeq.current;
    setTabs((prev) =>
      prev.map((t) => {
        if (t.id !== activeTab.id) return t;
        return {
          ...t,
          root: replaceLeafSource(t.root, leafId, { kind: "local" }),
          // 단일 leaf인 경우엔 탭 라벨도 자동 갱신
          label: t.root.kind === "leaf" ? tr.localShellN(n) : t.label,
        };
      }),
    );
    if (mismatch?.leafId === leafId) setMismatch(null);
    if (firstContact?.leafId === leafId) setFirstContact(null);
  }

  function selectHostForActive(hostId: string) {
    if (!activeTab || !focusedLeaf) return;
    if (
      focusedLeaf.source.kind === "ssh" &&
      focusedLeaf.source.hostId === hostId
    ) {
      return;
    }
    const leafId = focusedLeaf.id;
    setTabs((prev) =>
      prev.map((t) => {
        if (t.id !== activeTab.id) return t;
        return {
          ...t,
          root: replaceLeafSource(t.root, leafId, { kind: "ssh", hostId }),
          label: t.root.kind === "leaf" ? labelForHost(hostId) : t.label,
        };
      }),
    );
    if (mismatch?.leafId === leafId) setMismatch(null);
    if (firstContact?.leafId === leafId) setFirstContact(null);
  }

  // --- 분할 / 패널 액션 ----------------------------------------------------

  function splitActivePane(direction: "vertical" | "horizontal") {
    if (!activeTab || !focusedLeaf) return;
    const newLeafId = newId();
    setTabs((prev) =>
      prev.map((t) => {
        if (t.id !== activeTab.id) return t;
        const root = splitLeaf(
          t.root,
          focusedLeaf.id,
          { kind: "leaf", id: newLeafId, source: focusedLeaf.source },
          direction,
        );
        return { ...t, root, focusedPaneId: newLeafId };
      }),
    );
  }

  function closePane(tabId: string, leafId: string) {
    setTabs((prev) =>
      prev.map((t) => {
        if (t.id !== tabId) return t;
        const root = removeLeaf(t.root, leafId);
        if (!root) {
          // root가 단일 leaf였음 → 탭 자체를 닫아야 함. 우선 placeholder로 두고
          // 외부에서 closeTab(tabId)로 처리.
          return t;
        }
        const nextFocus =
          t.focusedPaneId === leafId ? firstLeafId(root) : t.focusedPaneId;
        return { ...t, root, focusedPaneId: nextFocus };
      }),
    );
    // 분할이 아닌 경우 (single leaf) → 탭 닫기로 위임
    const tab = tabs.find((t) => t.id === tabId);
    if (tab && tab.root.kind === "leaf" && tab.root.id === leafId) {
      closeTab(tabId);
    }
    if (mismatch?.leafId === leafId) setMismatch(null);
    if (firstContact?.leafId === leafId) setFirstContact(null);
  }

  function focusPane(tabId: string, leafId: string) {
    setTabs((prev) =>
      prev.map((t) =>
        t.id === tabId ? { ...t, focusedPaneId: leafId } : t,
      ),
    );
  }

  function setPaneRatio(tabId: string, path: number[], ratio: number) {
    setTabs((prev) =>
      prev.map((t) =>
        t.id === tabId ? { ...t, root: setRatioByPath(t.root, path, ratio) } : t,
      ),
    );
  }

  function focusNeighborOrSwitchTab(
    arrow: "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown",
  ) {
    if (!activeTab) return;
    // 분할이 있는 경우 — 같은 탭 내에서 인접 leaf로 focus 이동
    if (activeTab.root.kind === "split") {
      const dirMap = {
        ArrowLeft: "left",
        ArrowRight: "right",
        ArrowUp: "up",
        ArrowDown: "down",
      } as const;
      const target = neighborLeafId(
        activeTab.root,
        activeTab.focusedPaneId,
        dirMap[arrow],
      );
      if (target) {
        focusPane(activeTab.id, target);
        return;
      }
    }
    // 분할이 없거나 인접 패널이 없으면 탭 좌/우 이동으로 사용
    if (arrow === "ArrowLeft") {
      moveTab(activeTab.id, -1);
    } else if (arrow === "ArrowRight") {
      moveTab(activeTab.id, 1);
    }
  }

  // 활성 호스트의 파일 브라우저 열기 (#116) — 툴바 버튼과 단축키가 공유한다.
  // 시작 위치: 패널의 작업 폴더(#168 — tmux 창·실행 중 프로그램·셸, 없으면 OSC 7) → 홈.
  function openFilesForActive() {
    if (!activeHostId) return;
    const hostId = activeHostId;
    const paneId = activeTab?.focusedPaneId;
    const open = (initialRemotePath?: string) =>
      setFileBrowser({
        hostId,
        hostLabel: labelForHost(hostId),
        initialRemotePath,
      });
    if (!paneId) {
      open(undefined);
      return;
    }
    void resolveLeafCwd(paneId)
      .then((p) => open(p ?? undefined))
      .catch(() => open(undefined));
  }

  // 키보드 단축키
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      onKeyImpl(e);
      // 캡처 단계(non-macOS)에서 우리가 처리한(preventDefault한) 키는 전파를 끊어
      // xterm이 같은 키를 제어문자로 PTY에 보내는 이중 처리를 막는다.
      if (e.defaultPrevented) e.stopPropagation();
    }
    function onKeyImpl(e: KeyboardEvent) {
      const kb = settings.keybindings;
      // 명령 팔레트 (편집 중이어도 동작).
      if (matchesBinding(e, kb.commandPalette)) {
        e.preventDefault();
        setCmdPaletteOpen((v) => !v);
        return;
      }
      if (editingTabId) return;

      // 사용자 정의 단축키 매칭 (각 바인딩이 수정자까지 self-describe).
      if (matchesBinding(e, kb.renameTab)) {
        // 파일 트리·편집 탭 안의 F2는 파일 이름 바꾸기다(#166).
        if ((e.target as HTMLElement | null)?.closest?.("[data-file-ui]")) return;
        if (activeTabId && !activeFileId) {
          e.preventDefault();
          setEditingTabId(activeTabId);
        }
        return;
      }
      if (matchesBinding(e, kb.newTab)) {
        e.preventDefault();
        newLocalTab();
        return;
      }
      if (matchesBinding(e, kb.closeTab)) {
        e.preventDefault();
        if (activeFileId) void closeFileTab(activeFileId);
        else if (activeTabId) closeTab(activeTabId);
        return;
      }
      if (matchesBinding(e, kb.splitVertical)) {
        e.preventDefault();
        splitActivePane("vertical");
        return;
      }
      if (matchesBinding(e, kb.splitHorizontal)) {
        e.preventDefault();
        splitActivePane("horizontal");
        return;
      }
      if (matchesBinding(e, kb.duplicateTab)) {
        e.preventDefault();
        if (activeTabId) duplicateTab(activeTabId);
        return;
      }
      if (matchesBinding(e, kb.toggleHostPanel)) {
        e.preventDefault();
        toggleHostPanel();
        return;
      }
      if (matchesBinding(e, kb.toggleAiPanel)) {
        e.preventDefault();
        toggleAiPanel();
        return;
      }
      if (matchesBinding(e, kb.nextTab) || matchesBinding(e, kb.prevTab)) {
        e.preventDefault();
        // 터미널 탭 다음에 파일 탭(#166) — 한 줄의 순서대로 돈다.
        const order = [
          ...tabs.map((t) => ({ file: false, id: t.id })),
          ...fileDocs.map((d) => ({ file: true, id: d.id })),
        ];
        const idx = order.findIndex((o) =>
          activeFileId ? o.file && o.id === activeFileId : !o.file && o.id === activeTabId,
        );
        if (idx < 0) return;
        const step = matchesBinding(e, kb.prevTab) ? -1 : 1;
        const next = order[(idx + step + order.length) % order.length];
        if (next.file) activateFile(next.id);
        else activateTerminalTab(next.id);
        return;
      }
      // 앱 액션 단축키 (#116) — 종전엔 버튼/명령 팔레트로만 열렸다.
      if (matchesBinding(e, kb.openSettings)) {
        e.preventDefault();
        setShowSettings(true);
        return;
      }
      if (matchesBinding(e, kb.openDashboard)) {
        e.preventDefault();
        setDashboardOpen(true);
        return;
      }
      if (matchesBinding(e, kb.tmuxSessions)) {
        e.preventDefault();
        setTmuxPickerOpen(true);
        return;
      }
      if (matchesBinding(e, kb.portForward)) {
        e.preventDefault();
        setPortForwardOpen(true);
        return;
      }
      if (matchesBinding(e, kb.toggleBroadcast)) {
        e.preventDefault();
        setBroadcast((v) => !v);
        return;
      }
      if (matchesBinding(e, kb.openFiles)) {
        e.preventDefault();
        // 메인 데스크탑 창: 왼쪽 패널을 [파일]로(#166). 그 밖에는 종전처럼 파일 브라우저.
        if (FILES_ENABLED) {
          setLeftMode("files");
          if (!settings.layout.showHostPanel) toggleHostPanel();
        } else {
          openFilesForActive();
        }
        return;
      }

      // 고정 단축키(다중키라 재지정 불가): Ctrl/⌘ 필요.
      if (!e.ctrlKey && !e.metaKey) return;
      // Ctrl+Shift+방향키 — 분할이 있으면 패널 포커스 이동, 아니면 탭 좌/우 이동
      if (
        e.shiftKey &&
        (e.key === "ArrowLeft" ||
          e.key === "ArrowRight" ||
          e.key === "ArrowUp" ||
          e.key === "ArrowDown")
      ) {
        e.preventDefault();
        focusNeighborOrSwitchTab(e.key);
        return;
      }
      // Ctrl+숫자 — N번째 탭
      if (e.key.length === 1 && e.key >= "1" && e.key <= "9") {
        const idx = parseInt(e.key, 10) - 1;
        if (idx < tabs.length) {
          e.preventDefault();
          activateTerminalTab(tabs[idx].id);
        }
      }
    }
    // macOS: 버블 단계(기존 동작 유지 — ⌘ 조합은 xterm이 안 삼킨다).
    // Windows/Linux: xterm이 Ctrl 조합(Ctrl+K 등)을 stopPropagation으로 삼키므로,
    // 캡처 단계로 등록해 터미널에 포커스가 있어도 앱 단축키가 먼저 동작하게 한다.
    window.addEventListener("keydown", onKey, !IS_MAC);
    return () => window.removeEventListener("keydown", onKey, !IS_MAC);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabs, activeTabId, editingTabId, activeTab, focusedLeaf, settings.keybindings, activeFileId, fileDocs, settings.layout.showHostPanel]);

  // 탭 드래그 분리: 탭을 창 밖으로 끌어내 떼면 그 위치에 새 창. (창 경계 밖 또는 탭바
  // 아래로 충분히 내려가면 active.) 떼는 지점의 화면 좌표를 새 창 위치로 쓴다.
  useEffect(() => {
    if (!drag) return;
    const THRESHOLD_Y = 110; // 탭바 아래로 충분히
    const isOutside = (e: MouseEvent) =>
      e.clientX < 0 ||
      e.clientY < 0 ||
      e.clientX > window.innerWidth ||
      e.clientY > window.innerHeight;
    function move(e: MouseEvent) {
      if (isOutside(e) || e.clientY > THRESHOLD_Y) {
        setDrag((d) => (d && !d.active ? { ...d, active: true } : d));
      }
    }
    function up(e: MouseEvent) {
      const tabId = drag!.tabId;
      const detach = drag!.active && (isOutside(e) || e.clientY > THRESHOLD_Y);
      setDrag(null);
      // 떼는 지점(스크린 좌표)에 새 창을 띄운다. 화면 밖으로 약간 벗어나도 보이도록 보정.
      if (detach) {
        void detachLeafToNewWindow(tabId, {
          x: Math.max(0, e.screenX - 40),
          y: Math.max(0, e.screenY - 20),
        });
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setDrag(null);
    }
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      window.removeEventListener("keydown", onKey);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drag]);

  if (!bootstrapped) {
    return (
      <LangProvider lang={lang}>
        <main
          style={{
            width: "100vw",
            height: "100vh",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            background: "#1e1e1e",
            color: "#9aa",
            fontSize: 13,
          }}
        >
          {tr.initDetached}
        </main>
      </LangProvider>
    );
  }

  if (phase === "splash")
    return (
      <LangProvider lang={lang}>
        <SplashScreen />
      </LangProvider>
    );
  if (phase === "onboarding") {
    return (
      <LangProvider lang={lang}>
        <OnboardingFlow
          onComplete={() => {
            setOnboarded();
            setPhase("ready");
          }}
        />
      </LangProvider>
    );
  }

  // 호스트 목록 — 데스크탑은 좌측 고정 컬럼, 모바일은 슬라이드오버 시트에서 공유한다(#114).
  const hostListEl = (
    <HostList
      activeHostId={activeHostId}
      isLocalActive={!!isLocalActive}
      onSelect={(id) => {
        // 모바일: 활성 탭이 없거나 빈 상태면 새 SSH 탭으로 연다(로컬 셸 폴백 없음). 시트는 닫는다.
        if (isMobile) {
          if (activeTab && focusedLeaf) selectHostForActive(id);
          else newSshTab(id);
          setMobilePanel(null);
        } else {
          selectHostForActive(id);
        }
      }}
      onOpenInNewTab={(id) => {
        void reloadHosts();
        newSshTab(id);
        if (isMobile) setMobilePanel(null);
      }}
      onSelectLocal={selectLocalForActive}
      activeSessionCountForHost={activeSessionCountForHost}
      onHostDeleted={(id) => {
        detachHostFromAllTabs(id);
        void reloadHosts();
      }}
    />
  );

  // AI 패널 묶음 — 탭별 mount(display 토글) + 빈 상태 폴백. 데스크탑 우측 컬럼/모바일 시트 공유.
  const aiPanelsEl = (
    <>
      {tabs.map((tab) => {
        const fLeaf = findLeaf(tab.root, tab.focusedPaneId);
        const fSource = fLeaf && fLeaf.kind === "leaf" ? fLeaf.source : null;
        return (
          <div
            key={tab.id}
            style={{
              display: tab.id === activeTabId ? "flex" : "none",
              flex: 1,
              minHeight: 0,
            }}
          >
            <AIPanel
              activeTab={tab}
              focusedSource={fSource}
              focusedPaneId={tab.focusedPaneId}
              paneCount={collectLeaves(tab.root).length}
              contextLabel={
                fSource && fSource.kind === "ssh"
                  ? labelForHost(fSource.hostId)
                  : undefined
              }
              onActiveSession={(sid) => {
                aiSessionByTab.current[tab.id] = sid;
              }}
              initialSessionId={attachAiByTab[tab.id]}
              getSessionId={(pid) => sessionByLeaf.current[pid]}
              contextLines={settings.general.aiContextLines}
            />
          </div>
        );
      })}
      {/* 탭이 없을 때(모바일 빈 상태)도 AI 패널을 1개 띄워, LLM 백엔드 추가/대화가
          가능하도록 한다 — 종전엔 tabs.map이 비어 우측 컬럼이 빈칸이었다(#114). */}
      {tabs.length === 0 && (
        <div style={{ display: "flex", flex: 1, minHeight: 0 }}>
          <AIPanel
            activeTab={null}
            focusedSource={null}
            focusedPaneId={null}
            paneCount={0}
            contextLines={settings.general.aiContextLines}
          />
        </div>
      )}
    </>
  );

  return (
    <LangProvider lang={lang}>
    <main
      style={{
        width: "100vw",
        height: "100dvh",
        display: "flex",
        flexDirection: "column",
        background: "#1e1e1e",
        color: "#e6e6e6",
      }}
    >
      <TitleBar
        activeTab={activeTab}
        tabCount={tabs.length}
        canOpenFiles={!!activeHostId}
        onOpenFiles={openFilesForActive}
        onOpenSettings={() => setShowSettings(true)}
        broadcast={broadcast}
        onToggleBroadcast={() => setBroadcast((v) => !v)}
        onOpenDashboard={() => setDashboardOpen(true)}
      />
      <TabBar
        tabs={tabs}
        activeTabId={activeFileId ? null : activeTabId}
        alertedTabIds={tabAlerts}
        agentTabMarks={agentTabMarks}
        editingTabId={editingTabId}
        onActivate={activateTerminalTab}
        onActivateByKey={(id) => {
          tabKeyNavRef.current = true;
          activateTerminalTab(id);
        }}
        hostOf={(t) => {
          const l = findLeaf(t.root, t.focusedPaneId);
          return l && l.kind === "leaf" && l.source.kind === "ssh" ? l.source.hostId : null;
        }}
        fileTabs={FILES_ENABLED ? fileDocs : []}
        activeFileId={activeFileId}
        onActivateFile={activateFile}
        onCloseFile={(id) => void closeFileTab(id)}
        onClose={closeTab}
        onNew={newLocalTab}
        onContextMenu={(tabId, x, y) => setContextMenu({ tabId, x, y })}
        onRenameCommit={(id, label) => {
          renameTab(id, label);
          setEditingTabId(null);
        }}
        onRenameCancel={() => setEditingTabId(null)}
        onStartRename={(id) => setEditingTabId(id)}
        onTabPointerDown={(id) => {
          if (tabs.length > 0) setDrag({ tabId: id, active: false });
        }}
      />

      {!isMobile && !IS_DETACHED_WINDOW && <UpdateBanner />}

      {/* 모바일 툴바 — 호스트/AI 시트 토글. 물리 키보드·마우스 없이 패널을 여닫는다(#114). */}
      {isMobile && (
        <div
          style={{
            display: "flex",
            gap: 8,
            padding: "6px 10px",
            background: "#17171b",
            borderBottom: "1px solid #2a2a30",
            flexShrink: 0,
          }}
        >
          <button
            onClick={() =>
              setMobilePanel((p) => (p === "host" ? null : "host"))
            }
            style={{ ...mobileTabBtn, ...(mobilePanel === "host" ? mobileTabBtnOn : null) }}
          >
            ☰ Hosts
          </button>
          <button
            onClick={() => setMobilePanel((p) => (p === "ai" ? null : "ai"))}
            style={{ ...mobileTabBtn, ...(mobilePanel === "ai" ? mobileTabBtnOn : null) }}
          >
            ✨ AI
          </button>
        </div>
      )}

      <div
        ref={layoutRowRef}
        style={{
          flex: 1,
          display: "flex",
          minHeight: 0,
          position: "relative",
        }}
      >
        {!isMobile && layout.showHostPanel && (
          <>
            <div
              style={{
                width: layout.hostPanelWidth,
                flexShrink: 0,
                minWidth: 0,
                display: "flex",
              }}
            >
              {FILES_ENABLED ? (
                <LeftPanel
                  mode={leftMode}
                  onMode={setLeftMode}
                  servers={hostListEl}
                  agents={
                    <AgentPanel
                      rows={agentRows}
                      onJump={jumpAgent}
                      screenOf={(r) => (r.server ? r.server.lines : (getTerminal(r.paneId)?.getScreen?.() ?? []))}
                      onAnswer={answerAgent}
                      onSend={sendToAgents}
                      onLaunch={() => setLaunchOpen(true)}
                      scanServers={scanServers}
                      onScanServers={setScanServers}
                      scanFailed={scanFailed.map((h) => labelForHost(h))}
                    />
                  }
                  agentCount={agentRows.length}
                  agentWaiting={agentWaiting}
                  files={
                    <div data-file-ui style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
                      <FilePanel
                        target={fileTarget}
                        visible={leftMode === "files"}
                        hostLabel={labelForHost}
                        activePaneId={activeTab?.focusedPaneId ?? null}
                        onOpenFile={openFileTab}
                        onOpenBothSides={(hostId, path) =>
                          setFileBrowser({ hostId, hostLabel: labelForHost(hostId), initialRemotePath: path })
                        }
                      />
                    </div>
                  }
                />
              ) : (
                hostListEl
              )}
            </div>
            <PanelEdge
              side="host"
              collapsed={false}
              onToggle={toggleHostPanel}
              onResizeStart={(e) => startPanelResize("host", e)}
            />
          </>
        )}
        {!isMobile && !layout.showHostPanel && (
          <PanelEdge
            side="host"
            collapsed
            onToggle={toggleHostPanel}
            onResizeStart={() => {}}
          />
        )}

        <div
          style={{
            flex: 1,
            minWidth: 0,
            display: "flex",
            flexDirection: "column",
            position: "relative",
          }}
        >
          {tabs.length === 0 && !activeFileId && (
            <div
              style={{
                flex: 1,
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                gap: 10,
                color: "#7a8290",
                textAlign: "center",
                padding: 24,
              }}
            >
              <div style={{ fontSize: 40 }}>🖥️</div>
              <div style={{ fontSize: 15, color: "#cdd3da" }}>
                {tr.pickHostTitle}
              </div>
              <div style={{ fontSize: 12, lineHeight: 1.6 }}>
                {tr.pickHostHint}
              </div>
            </div>
          )}
          {tabs.map((tab) => (
            <div
              key={tab.id}
              style={{
                display: tab.id === activeTabId && !activeFileId ? "flex" : "none",
                flex: 1,
                minHeight: 0,
              }}
            >
              <PaneView
                pane={tab.root}
                focusedPaneId={tab.focusedPaneId}
                showHeaders={tab.root.kind === "split"}
                onFocus={(leafId) => focusPane(tab.id, leafId)}
                onClosePane={(leafId) => closePane(tab.id, leafId)}
                onRatioChange={(path, ratio) =>
                  setPaneRatio(tab.id, path, ratio)
                }
                onSshError={(leafId, err) =>
                  handleSshError(tab.id, leafId, err)
                }
                onSshConnected={(leafId) => {
                  const tmux = attachTmuxOnConnect(tab.id, leafId);
                  void handleSshConnected(tab.id, leafId);
                  return tmux;
                }}
                retryByLeaf={retryByLeaf}
                passwordByLeaf={passwordByLeaf}
                labelForSource={labelForSource}
                termSettings={settings.terminal}
                onSession={(leafId, sid) => {
                  sessionByLeaf.current[leafId] = sid;
                  // (#203) 로컬에서 띄운 에이전트 — 새 셸에 실행 줄을 입력한다.
                  const launch = pendingStartByLeaf.current[leafId];
                  if (launch && "local" in launch) {
                    delete pendingStartByLeaf.current[leafId];
                    getTerminal(leafId)?.sendInput(launch.local);
                  }
                  // 살아 있던 세션에 재attach됐으면(#153/#160) 그 안의 tmux도 그대로다 — 복원용
                  // tmux attach 명령을 또 보내면 실행 중인 프로그램에 그 글자가 입력된다.
                  if (initAttachByLeaf.current[leafId] === sid) {
                    // (#202) 이름은 잃지 않는다 — 그 세션이 나중에 끊기면 재접속 때 이 tmux로 돌아간다.
                    const keep = initTmuxByLeaf.current[leafId];
                    if (keep && !tmuxByLeaf.current[leafId]) tmuxByLeaf.current[leafId] = keep;
                    delete initTmuxByLeaf.current[leafId];
                  }
                  // 세션 복원 (#90): 활성 탭의 leaf만 즉시 재attach — 숨김 탭은 0크기라
                  // xterm이 기본 80x24이고, 그 크기로 attach하면 TUI가 좁게 그려진다.
                  // 숨김 탭의 attach는 탭 활성화(fit 후) 시점에 flushPendingTmux로 처리.
                  const at = tabsRef.current.find(
                    (t) => t.id === activeTabIdRef.current,
                  );
                  if (at && findLeaf(at.root, leafId)) flushPendingTmux(leafId);
                }}
                attachSessionByLeaf={attachSessionByLeaf}
                attachScreenByLeaf={attachScreenByLeaf}
                restoreAttachByLeaf={initAttachByLeaf.current}
              />
            </div>
          ))}
          {/* 파일 편집 탭(#166) — 탭마다 편집기를 유지하고 활성 탭만 보인다. */}
          {FILES_ENABLED &&
            fileDocs.map((d) => (
              <div key={d.id} data-file-ui style={{ display: d.id === activeFileId ? "flex" : "none", flex: 1, minHeight: 0 }}>
                <Suspense fallback={null}>
                  <FileEditor
                    id={d.id}
                    active={d.id === activeFileId}
                    hostLabel={labelForHost}
                    onDownload={downloadDocFile}
                  />
                </Suspense>
              </div>
            ))}
          {/* 모바일 온스크린 키바 — 터미널 탭이 활성일 때 하단에(물리 키보드 대체, #114). */}
          {isMobile && activeTab && (
            <MobileKeyBar
              onSend={(d) =>
                getTerminal(activeTab.focusedPaneId)?.sendInput(d)
              }
            />
          )}
        </div>

        {/* 우측 AI 패널 — 데스크탑은 탭별 mount(display 토글) 고정폭 컬럼. */}
        {!isMobile && !layout.showAiPanel && (
          <PanelEdge
            side="ai"
            collapsed
            onToggle={toggleAiPanel}
            onResizeStart={() => {}}
          />
        )}
        {!isMobile && layout.showAiPanel && (
          <>
            <PanelEdge
              side="ai"
              collapsed={false}
              onToggle={toggleAiPanel}
              onResizeStart={(e) => startPanelResize("ai", e)}
            />
            <div
              style={{
                width: layout.aiPanelWidth,
                flexShrink: 0,
                minWidth: 0,
                display: "flex",
                flexDirection: "column",
              }}
            >
              {aiPanelsEl}
            </div>
          </>
        )}

        {/* 모바일 슬라이드오버 시트 — 호스트 목록(좌)·AI(우). backdrop 탭으로 닫힘(#114). */}
        {isMobile && mobilePanel === "host" && (
          <MobileSheet
            side="left"
            width={layout.hostPanelWidth}
            onClose={() => setMobilePanel(null)}
          >
            {hostListEl}
          </MobileSheet>
        )}
        {isMobile && mobilePanel === "ai" && (
          <MobileSheet
            side="right"
            width={layout.aiPanelWidth}
            onClose={() => setMobilePanel(null)}
          >
            {aiPanelsEl}
          </MobileSheet>
        )}
      </div>

      {/* 하단 AI 사용량(#181) — 데스크톱 메인 창에서만. */}
      <UsageBar enabled={settings.general.aiUsageBar && !isMobile && !IS_DETACHED_WINDOW} />

      {unsavedAsk && (
        <UnsavedDialog
          docs={unsavedAsk.docs}
          reason={unsavedAsk.reason}
          hostLabel={labelForHost}
          onChoose={unsavedAsk.resolve}
        />
      )}
      {toasts.length > 0 && (
        <div style={{ position: "fixed", right: 16, bottom: 16, zIndex: 1900, display: "flex", flexDirection: "column", gap: 8, maxWidth: 380 }}>
          {toasts.map((t) => (
            <div
              key={t.id}
              role="status"
              style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 12px", borderRadius: 8, fontSize: 12, background: "#23232a", border: `1px solid ${t.kind === "error" ? "#7a2e2e" : t.kind === "ok" ? "#2e6b45" : "#3a3a44"}`, color: t.kind === "error" ? "#f2c0c0" : "#e6e6e6", boxShadow: "0 8px 24px rgba(0,0,0,0.45)" }}
            >
              <span style={{ flex: 1, wordBreak: "break-word" }}>{t.text}</span>
              {t.action && (
                <button
                  onClick={() => {
                    t.action!.run();
                    dismissToast(t.id);
                  }}
                  style={{ background: "#2f5fb3", border: "none", borderRadius: 4, color: "#fff", fontSize: 12, padding: "3px 8px", cursor: "pointer", whiteSpace: "nowrap" }}
                >
                  {t.action.label}
                </button>
              )}
              <button onClick={() => dismissToast(t.id)} style={{ background: "transparent", border: "none", color: "#8a93a3", cursor: "pointer", fontSize: 14 }}>
                ×
              </button>
            </div>
          ))}
        </div>
      )}
      {fileBrowser && (
        <FileBrowser
          hostId={fileBrowser.hostId}
          hostLabel={fileBrowser.hostLabel}
          initialRemotePath={fileBrowser.initialRemotePath}
          onClose={() => setFileBrowser(null)}
        />
      )}

      {showSettings && (
        <SettingsModal
          settings={settings}
          onChange={updateSettings}
          onClose={() => setShowSettings(false)}
        />
      )}

      {cmdPaletteOpen && (
        <CommandPalette
          items={paletteItems}
          placeholder={pal.placeholder}
          emptyText={pal.noResults}
          onClose={() => setCmdPaletteOpen(false)}
        />
      )}

      {dashboardOpen && (
        <SessionDashboard
          rows={dashRows}
          onJump={(tabId) => setActiveTabId(tabId)}
          onClose={() => setDashboardOpen(false)}
        />
      )}

      {portForwardOpen && (
        <PortForwardModal hosts={hosts} onClose={() => setPortForwardOpen(false)} />
      )}

      {launchOpen && (
        <AgentLaunchModal
          hosts={hosts}
          allowLocal={!isMobile && currentPlatform() !== "windows"}
          defaultWhere={focusedLeaf ? (focusedLeaf.source.kind === "ssh" ? focusedLeaf.source.hostId : "local") : null}
          defaultFolder={focusedLeaf ? (getTerminal(focusedLeaf.id)?.getCwd() ?? null) : null}
          onLaunch={launchAgents}
          onClose={() => setLaunchOpen(false)}
        />
      )}

      {tmuxPickerOpen && focusedLeaf && (
        <TmuxPicker
          source={focusedLeaf.source}
          sshSessionId={sessionByLeaf.current[focusedLeaf.id] ?? null}
          onPick={(input, sessionName) => {
            getTerminal(focusedLeaf.id)?.sendInput(input);
            tmuxByLeaf.current[focusedLeaf.id] = sessionName;
            labelTabForLeaf(focusedLeaf.id, sessionName);
            setTmuxPickerOpen(false);
            getTerminal(focusedLeaf.id)?.focus();
          }}
          onClose={() => setTmuxPickerOpen(false)}
        />
      )}

      {drag?.active && <DropZoneOverlay />}

      {mergeHover && (
        <MergeDropOverlay
          label={lang === "ko" ? "여기에 놓으면 합쳐집니다" : "Drop here to merge"}
        />
      )}

      {contextMenu &&
        (() => {
          const target = tabs.find((t) => t.id === contextMenu.tabId);
          if (!target) return null;
          const idx = tabs.findIndex((t) => t.id === contextMenu.tabId);
          return (
            <TabContextMenu
              x={contextMenu.x}
              y={contextMenu.y}
              tabLabel={target.label}
              isSoleTab={tabs.length === 1}
              hasRightTabs={idx < tabs.length - 1}
              canMoveLeft={idx > 0}
              canMoveRight={idx < tabs.length - 1}
              onDismiss={() => setContextMenu(null)}
              onRename={() => setEditingTabId(contextMenu.tabId)}
              onDuplicate={() => duplicateTab(contextMenu.tabId)}
              onDetach={() => {
                void detachLeafToNewWindow(contextMenu.tabId);
              }}
              onMoveLeft={() => moveTab(contextMenu.tabId, -1)}
              onMoveRight={() => moveTab(contextMenu.tabId, 1)}
              onSplitVertical={() => {
                setActiveTabId(contextMenu.tabId);
                splitActivePane("vertical");
              }}
              onSplitHorizontal={() => {
                setActiveTabId(contextMenu.tabId);
                splitActivePane("horizontal");
              }}
              onCloseSelf={() => closeTab(contextMenu.tabId)}
              onCloseOthers={() => closeOthers(contextMenu.tabId)}
              onCloseRight={() => closeRight(contextMenu.tabId)}
            />
          );
        })()}

      {showFirstContact && (
        <FirstContactModal
          info={{
            host: showFirstContact.host,
            port: showFirstContact.port,
            algorithm: showFirstContact.algorithm,
            fingerprint: showFirstContact.fingerprint,
          }}
          onCancel={() => setFirstContact(null)}
          onTrusted={() => {
            const leafId = showFirstContact.leafId;
            setFirstContact(null);
            bumpRetry(leafId);
          }}
        />
      )}
      {showConnError && (
        <ConnectionErrorModal
          info={{ label: showConnError.label, message: showConnError.message }}
          onClose={() => setConnError(null)}
          onRetry={() => {
            const leafId = showConnError.leafId;
            setConnError(null);
            bumpRetry(leafId);
          }}
        />
      )}

      {showPasswordPrompt && (
        <PasswordPromptModal
          info={{
            host: showPasswordPrompt.host,
            port: showPasswordPrompt.port,
            user: showPasswordPrompt.user,
          }}
          onCancel={() => setPasswordPrompt(null)}
          onSubmit={(pw, remember) => {
            const leafId = showPasswordPrompt.leafId;
            setPasswordByLeaf((prev) => ({ ...prev, [leafId]: pw }));
            setRememberByLeaf((prev) => ({ ...prev, [leafId]: remember }));
            setPasswordPrompt(null);
            bumpRetry(leafId);
          }}
        />
      )}

      {showMismatch && (
        <HostKeyMismatchModal
          info={{
            host: showMismatch.host,
            port: showMismatch.port,
            algorithm: showMismatch.algorithm,
            stored: showMismatch.stored,
            presented: showMismatch.presented,
          }}
          onCancel={() => setMismatch(null)}
          onTrusted={() => {
            const leafId = showMismatch.leafId;
            setMismatch(null);
            bumpRetry(leafId);
          }}
        />
      )}
    </main>
    </LangProvider>
  );
}

/** 드래그 분리 드롭존: 탭바 아래 영역을 덮는 안내 오버레이. mouseup은 App이 window에서 처리. */
function DropZoneOverlay() {
  const t = useT(STR);
  return (
    <div
      style={{
        position: "fixed",
        inset: "66px 0 0 0",
        background: "rgba(10, 16, 32, 0.55)",
        border: "2px dashed #4a9eff",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: 8,
        zIndex: 900,
        color: "#fff",
        textAlign: "center",
        userSelect: "none",
        pointerEvents: "none", // mouseup이 통과하도록 — 분리 판정은 window 리스너에서
      }}
    >
      <div style={{ fontSize: 32 }}>🔲</div>
      <div style={{ fontSize: 16 }}>{t.dropToDetach}</div>
      <div style={{ fontSize: 12, color: "#bcd" }}>{t.escCancel}</div>
    </div>
  );
}

/** 창 합치기 안내: 다른 창이 이 창 위로 드래그되는 동안 표시. */
function MergeDropOverlay({ label }: { label: string }) {
  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(10, 16, 32, 0.5)",
        border: "3px dashed #4a9eff",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: 10,
        zIndex: 950,
        color: "#fff",
        textAlign: "center",
        userSelect: "none",
        pointerEvents: "none",
      }}
    >
      <div style={{ fontSize: 40 }}>⊕</div>
      <div style={{ fontSize: 18 }}>{label}</div>
    </div>
  );
}

/** root 트리에서 hostId 매칭 leaf를 모두 로컬셸로 swap. 변경이 없으면 동일 참조 반환. */
function swapHostLeavesToLocal(root: Pane, hostId: string): Pane {
  if (root.kind === "leaf") {
    if (root.source.kind === "ssh" && root.source.hostId === hostId) {
      return { ...root, source: { kind: "local" } };
    }
    return root;
  }
  const f = swapHostLeavesToLocal(root.first, hostId);
  const s = swapHostLeavesToLocal(root.second, hostId);
  if (f === root.first && s === root.second) return root;
  return { ...root, first: f, second: s };
}

/** root 트리에서 특정 leaf의 source만 교체. */
function replaceLeafSource(
  root: Pane,
  leafId: string,
  source: TerminalSource,
): Pane {
  if (root.kind === "leaf") {
    return root.id === leafId ? { ...root, source } : root;
  }
  return {
    ...root,
    first: replaceLeafSource(root.first, leafId, source),
    second: replaceLeafSource(root.second, leafId, source),
  };
}

export default App;
