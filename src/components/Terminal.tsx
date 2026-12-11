import { useEffect, useRef, useState } from "react";
import { Terminal as XTerm, IMarker } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { SerializeAddon } from "@xterm/addon-serialize";
import { SearchAddon } from "@xterm/addon-search";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { WebglAddon } from "@xterm/addon-webgl";
import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { confirm } from "@tauri-apps/plugin-dialog";
import { listen, UnlistenFn } from "@tauri-apps/api/event";
import "@xterm/xterm/css/xterm.css";
import { SshConnectError, TerminalSource, isSshConnectError } from "../types";
import {
  registerTerminal,
  unregisterTerminal,
  broadcastInput,
  isAppTeardown,
} from "../terminalRegistry";
import { emitCommandDone, emitTitleChange, emitAgentStatus, emitPaneNotice, emitTmuxScreen } from "../commandBus";
import { tmuxLeftMarker, tmuxStatusLine } from "../tmuxScreen";
import { Osc99Collector, parseOsc777, parseOsc9, parseProgramStatus, programStatusToScan } from "../agentSignals";
import { scanAgent, type AgentScan } from "../aiActivity";
import { SessionLogger } from "../sessionLog";
import { TerminalSettings, TERMINAL_THEMES } from "../settings";
import { addHistory, searchHistory, suggest } from "../commandHistory";
import { mobileCtrl, ctrlSeq } from "../mobileInput";
import { LangDict, useT } from "../i18n";
import { currentPlatform, isMacOS } from "../platform";
import {
  maybeStartTraceRecording,
  recordTracePty,
  releaseTraceRecording,
} from "../imeTraceRecorder";
import { copyText, readClipboard, readClipboardImage } from "../clipboard";
import { dismissToast, showToast } from "../toastBus";

// 비밀번호 프롬프트 감지 (#118) — 명령 히스토리/자동완성에 비밀번호가 새지 않게 한다.
// 출력의 마지막 줄이 "...password:", "[sudo] password for user:", "Enter passphrase ...:",
// "...암호:" 등이면 다음 입력 라인은 비밀번호로 보고 기록/제안에서 제외한다.
const PWD_PROMPT_RE = /(password|passphrase|암호|비밀번호|mot de passe|contraseña|passwort)[^\n]{0,80}:\s*$/i;
// 출력에서 ANSI 이스케이프/제어문자를 걷어내 프롬프트 텍스트만 본다(색상 코드 등 무시).
function stripAnsi(s: string): string {
  return s
    .replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, "") // OSC
    .replace(/\x1b[[\]()#;?]*[0-9;]*[A-Za-z]/g, "") // CSI/기타 이스케이프
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, ""); // 기타 제어문자(개행 \n\r은 유지)
}

const STR: LangDict<{
    sessionHandover: string;
    hostKeyMismatch: (host: string, port: number) => string;
    firstContact: (host: string, port: number) => string;
    passwordRequired: (user: string, host: string, port: number) => string;
    sshError: (msg: string) => string;
    failedToStart: (err: string) => string;
    historyPlaceholder: string;
    noHistoryMatch: string;
    sessionClosed: string;
    pasteUploading: string;
    pasteUploaded: (path: string) => string;
    pasteFailed: (why: string) => string;
    pasteTooLarge: string;
    reconnecting: string;
    linkMismatch: (url: string) => string;
    traceRecording: string;
    staleLogin: string;
  }
> = {
  en: {
    sessionHandover: "\r\n\x1b[36m[session handed over — continue in the new window]\x1b[0m",
    hostKeyMismatch: (host, port) =>
      `\r\n\x1b[31m[ssh] host key mismatch for ${host}:${port} — see warning dialog\x1b[0m`,
    firstContact: (host, port) =>
      `\r\n\x1b[33m[ssh] first contact with ${host}:${port} — verify fingerprint in dialog\x1b[0m`,
    passwordRequired: (user, host, port) =>
      `\r\n\x1b[33m[ssh] password required for ${user}@${host}:${port} — enter password in dialog\x1b[0m`,
    sshError: (msg) => `\r\n[ssh] ${msg}`,
    failedToStart: (err) => `\r\n[session] failed to start: ${err}`,
    historyPlaceholder: "Search command history (Enter to select, ESC to cancel)",
    noHistoryMatch: "No matching history",
    sessionClosed: "\r\n\x1b[33m[disconnected — press Enter to reconnect]\x1b[0m",
    pasteUploading: "Uploading the image to the server…",
    pasteUploaded: (p) => `Image uploaded: ${p}`,
    pasteFailed: (w) => `Couldn't upload the image: ${w}`,
    pasteTooLarge: "Image too large (10 MB max)",
    reconnecting: "\r\n\x1b[36m[reconnecting…]\x1b[0m",
    linkMismatch: (url) => `This link's text does not match where it goes. Open it?\n\n${url}`,
    traceRecording: "\x1b[33m[Recording input trace — everything typed in this tab is saved to a file. Do not type passwords. Stop from the command palette.]\x1b[0m\r\n",
    staleLogin: "\x1b[36m[This session was started before you logged out, so it could not be resumed — opened a new one]\x1b[0m\r\n",
  },
  ko: {
    sessionHandover: "\r\n\x1b[36m[세션 인계됨 — 새 창에서 계속]\x1b[0m",
    hostKeyMismatch: (host, port) =>
      `\r\n\x1b[31m[ssh] host key mismatch for ${host}:${port} — 경고 대화상자를 확인하세요\x1b[0m`,
    firstContact: (host, port) =>
      `\r\n\x1b[33m[ssh] first contact with ${host}:${port} — 대화상자에서 지문을 확인하세요\x1b[0m`,
    passwordRequired: (user, host, port) =>
      `\r\n\x1b[33m[ssh] password required for ${user}@${host}:${port} — 대화상자에 비밀번호를 입력하세요\x1b[0m`,
    sshError: (msg) => `\r\n[ssh] ${msg}`,
    failedToStart: (err) => `\r\n[session] failed to start: ${err}`,
    historyPlaceholder: "명령 히스토리 검색 (Enter 선택, ESC 취소)",
    noHistoryMatch: "일치하는 히스토리 없음",
    sessionClosed: "\r\n\x1b[33m[연결이 끊어졌습니다 — Enter 키로 다시 연결]\x1b[0m",
    pasteUploading: "이미지를 서버에 올리는 중…",
    pasteUploaded: (p) => `이미지를 올렸습니다: ${p}`,
    pasteFailed: (w) => `이미지를 올리지 못했습니다: ${w}`,
    pasteTooLarge: "이미지가 너무 큽니다 (10MB까지)",
    reconnecting: "\r\n\x1b[36m[다시 연결하는 중…]\x1b[0m",
    linkMismatch: (url) => `링크에 표시된 텍스트와 실제 주소가 다릅니다. 열까요?\n\n${url}`,
    traceRecording: "\x1b[33m[입력 트레이스 녹화 중 — 이 탭에 입력하는 모든 내용이 파일로 저장됩니다. 비밀번호를 입력하지 마세요. 명령 팔레트에서 중지합니다.]\x1b[0m\r\n",
    staleLogin: "\x1b[36m[로그아웃 전에 시작된 세션이라 이어 붙이지 못하고 새로 열었습니다]\x1b[0m\r\n",
  },
  es: {
    sessionHandover: "\r\n\x1b[36m[sesión transferida — continúa en la nueva ventana]\x1b[0m",
    hostKeyMismatch: (host, port) =>
      `\r\n\x1b[31m[ssh] host key mismatch for ${host}:${port} — consulta el diálogo de advertencia\x1b[0m`,
    firstContact: (host, port) =>
      `\r\n\x1b[33m[ssh] first contact with ${host}:${port} — verifica la huella en el diálogo\x1b[0m`,
    passwordRequired: (user, host, port) =>
      `\r\n\x1b[33m[ssh] password required for ${user}@${host}:${port} — introduce la contraseña en el diálogo\x1b[0m`,
    sshError: (msg) => `\r\n[ssh] ${msg}`,
    failedToStart: (err) => `\r\n[session] failed to start: ${err}`,
    historyPlaceholder: "Buscar en el historial de comandos (Enter para seleccionar, ESC para cancelar)",
    noHistoryMatch: "No hay coincidencias en el historial",
    sessionClosed: "\r\n\x1b[33m[desconectado — pulsa Enter para reconectar]\x1b[0m",
    pasteUploading: "Subiendo la imagen al servidor…",
    pasteUploaded: (p) => `Imagen subida: ${p}`,
    pasteFailed: (w) => `No se pudo subir la imagen: ${w}`,
    pasteTooLarge: "Imagen demasiado grande (máx. 10 MB)",
    reconnecting: "\r\n\x1b[36m[reconectando…]\x1b[0m",
    linkMismatch: (url) => `El texto de este enlace no coincide con su destino. ¿Abrirlo?\n\n${url}`,
    traceRecording: "\x1b[33m[Grabando traza de entrada: todo lo que escribas en esta pestaña se guarda en un archivo. No escribas contraseñas. Detenla desde la paleta de comandos.]\x1b[0m\r\n",
    staleLogin: "\x1b[36m[Esta sesión se inició antes de cerrar la sesión, así que no se pudo retomar; se abrió una nueva]\x1b[0m\r\n",
  },
  zh: {
    sessionHandover: "\r\n\x1b[36m[会话已交接 — 在新窗口中继续]\x1b[0m",
    hostKeyMismatch: (host, port) =>
      `\r\n\x1b[31m[ssh] host key mismatch for ${host}:${port} — 请查看警告对话框\x1b[0m`,
    firstContact: (host, port) =>
      `\r\n\x1b[33m[ssh] first contact with ${host}:${port} — 请在对话框中验证指纹\x1b[0m`,
    passwordRequired: (user, host, port) =>
      `\r\n\x1b[33m[ssh] password required for ${user}@${host}:${port} — 请在对话框中输入密码\x1b[0m`,
    sshError: (msg) => `\r\n[ssh] ${msg}`,
    failedToStart: (err) => `\r\n[session] failed to start: ${err}`,
    historyPlaceholder: "搜索命令历史（Enter 选择，ESC 取消）",
    noHistoryMatch: "没有匹配的历史记录",
    sessionClosed: "\r\n\x1b[33m[连接已断开 — 按 Enter 重新连接]\x1b[0m",
    pasteUploading: "正在把图片上传到服务器…",
    pasteUploaded: (p) => `图片已上传：${p}`,
    pasteFailed: (w) => `图片上传失败：${w}`,
    pasteTooLarge: "图片太大（最多 10 MB）",
    reconnecting: "\r\n\x1b[36m[正在重新连接…]\x1b[0m",
    linkMismatch: (url) => `此链接显示的文字与实际地址不一致。要打开吗？\n\n${url}`,
    traceRecording: "\x1b[33m[正在录制输入轨迹 — 在此标签页输入的所有内容都会保存到文件。请勿输入密码。在命令面板中停止。]\x1b[0m\r\n",
    staleLogin: "\x1b[36m[此会话在注销之前启动，无法接续——已新开一个]\x1b[0m\r\n",
  },
  ja: {
    sessionHandover: "\r\n\x1b[36m[セッションを引き継ぎました — 新しいウィンドウで続行]\x1b[0m",
    hostKeyMismatch: (host, port) =>
      `\r\n\x1b[31m[ssh] host key mismatch for ${host}:${port} — 警告ダイアログを確認してください\x1b[0m`,
    firstContact: (host, port) =>
      `\r\n\x1b[33m[ssh] first contact with ${host}:${port} — ダイアログでフィンガープリントを確認してください\x1b[0m`,
    passwordRequired: (user, host, port) =>
      `\r\n\x1b[33m[ssh] password required for ${user}@${host}:${port} — ダイアログにパスワードを入力してください\x1b[0m`,
    sshError: (msg) => `\r\n[ssh] ${msg}`,
    failedToStart: (err) => `\r\n[session] failed to start: ${err}`,
    historyPlaceholder: "コマンド履歴を検索（Enter で選択、ESC でキャンセル）",
    noHistoryMatch: "一致する履歴がありません",
    sessionClosed: "\r\n\x1b[33m[切断されました — Enter キーで再接続]\x1b[0m",
    pasteUploading: "画像をサーバーにアップロード中…",
    pasteUploaded: (p) => `画像をアップロードしました: ${p}`,
    pasteFailed: (w) => `画像をアップロードできませんでした: ${w}`,
    pasteTooLarge: "画像が大きすぎます（10 MB まで）",
    reconnecting: "\r\n\x1b[36m[再接続中…]\x1b[0m",
    linkMismatch: (url) => `このリンクの表示テキストと実際の宛先が一致しません。開きますか？\n\n${url}`,
    traceRecording: "\x1b[33m[入力トレースを記録中 — このタブで入力した内容はすべてファイルに保存されます。パスワードは入力しないでください。コマンドパレットから停止します。]\x1b[0m\r\n",
    staleLogin: "\x1b[36m[ログアウト前に始まったセッションのため再接続できず、新しく開きました]\x1b[0m\r\n",
  },
  ru: {
    sessionHandover: "\r\n\x1b[36m[сессия передана — продолжите в новом окне]\x1b[0m",
    hostKeyMismatch: (host, port) =>
      `\r\n\x1b[31m[ssh] host key mismatch for ${host}:${port} — см. диалог предупреждения\x1b[0m`,
    firstContact: (host, port) =>
      `\r\n\x1b[33m[ssh] first contact with ${host}:${port} — проверьте отпечаток в диалоге\x1b[0m`,
    passwordRequired: (user, host, port) =>
      `\r\n\x1b[33m[ssh] password required for ${user}@${host}:${port} — введите пароль в диалоге\x1b[0m`,
    sshError: (msg) => `\r\n[ssh] ${msg}`,
    failedToStart: (err) => `\r\n[session] failed to start: ${err}`,
    historyPlaceholder: "Поиск по истории команд (Enter — выбрать, ESC — отменить)",
    noHistoryMatch: "Нет совпадений в истории",
    sessionClosed: "\r\n\x1b[33m[соединение разорвано — нажмите Enter для переподключения]\x1b[0m",
    pasteUploading: "Загрузка изображения на сервер…",
    pasteUploaded: (p) => `Изображение загружено: ${p}`,
    pasteFailed: (w) => `Не удалось загрузить изображение: ${w}`,
    pasteTooLarge: "Изображение слишком большое (до 10 МБ)",
    reconnecting: "\r\n\x1b[36m[переподключение…]\x1b[0m",
    linkMismatch: (url) => `Текст ссылки не совпадает с её адресом. Открыть?\n\n${url}`,
    traceRecording: "\x1b[33m[Идёт запись трассы ввода — всё, что вы вводите в этой вкладке, сохраняется в файл. Не вводите пароли. Остановите через палитру команд.]\x1b[0m\r\n",
    staleLogin: "\x1b[36m[Сеанс был запущен до выхода из системы, поэтому его нельзя продолжить — открыт новый]\x1b[0m\r\n",
  },
  fr: {
    sessionHandover: "\r\n\x1b[36m[session transférée — continuez dans la nouvelle fenêtre]\x1b[0m",
    hostKeyMismatch: (host, port) =>
      `\r\n\x1b[31m[ssh] host key mismatch for ${host}:${port} — voir la boîte de dialogue d'avertissement\x1b[0m`,
    firstContact: (host, port) =>
      `\r\n\x1b[33m[ssh] first contact with ${host}:${port} — vérifiez l'empreinte dans la boîte de dialogue\x1b[0m`,
    passwordRequired: (user, host, port) =>
      `\r\n\x1b[33m[ssh] password required for ${user}@${host}:${port} — saisissez le mot de passe dans la boîte de dialogue\x1b[0m`,
    sshError: (msg) => `\r\n[ssh] ${msg}`,
    failedToStart: (err) => `\r\n[session] failed to start: ${err}`,
    historyPlaceholder: "Rechercher dans l'historique des commandes (Entrée pour sélectionner, ESC pour annuler)",
    noHistoryMatch: "Aucune correspondance dans l'historique",
    sessionClosed: "\r\n\x1b[33m[déconnecté — appuyez sur Entrée pour reconnecter]\x1b[0m",
    pasteUploading: "Envoi de l'image au serveur…",
    pasteUploaded: (p) => `Image envoyée : ${p}`,
    pasteFailed: (w) => `Impossible d'envoyer l'image : ${w}`,
    pasteTooLarge: "Image trop grande (10 Mo max.)",
    reconnecting: "\r\n\x1b[36m[reconnexion…]\x1b[0m",
    linkMismatch: (url) => `Le texte de ce lien ne correspond pas à sa destination. L'ouvrir ?\n\n${url}`,
    traceRecording: "\x1b[33m[Enregistrement de la trace de saisie — tout ce qui est tapé dans cet onglet est enregistré dans un fichier. Ne tapez pas de mot de passe. Arrêtez depuis la palette de commandes.]\x1b[0m\r\n",
    staleLogin: "\x1b[36m[Cette session a démarré avant votre déconnexion : impossible de la reprendre, une nouvelle a été ouverte]\x1b[0m\r\n",
  },
  de: {
    sessionHandover: "\r\n\x1b[36m[Sitzung übergeben — im neuen Fenster fortfahren]\x1b[0m",
    hostKeyMismatch: (host, port) =>
      `\r\n\x1b[31m[ssh] host key mismatch for ${host}:${port} — siehe Warndialog\x1b[0m`,
    firstContact: (host, port) =>
      `\r\n\x1b[33m[ssh] first contact with ${host}:${port} — Fingerabdruck im Dialog überprüfen\x1b[0m`,
    passwordRequired: (user, host, port) =>
      `\r\n\x1b[33m[ssh] password required for ${user}@${host}:${port} — Passwort im Dialog eingeben\x1b[0m`,
    sshError: (msg) => `\r\n[ssh] ${msg}`,
    failedToStart: (err) => `\r\n[session] failed to start: ${err}`,
    historyPlaceholder: "Befehlsverlauf durchsuchen (Enter zum Auswählen, ESC zum Abbrechen)",
    noHistoryMatch: "Keine passenden Verlaufseinträge",
    sessionClosed: "\r\n\x1b[33m[getrennt — Enter zum erneuten Verbinden]\x1b[0m",
    pasteUploading: "Bild wird auf den Server hochgeladen…",
    pasteUploaded: (p) => `Bild hochgeladen: ${p}`,
    pasteFailed: (w) => `Bild konnte nicht hochgeladen werden: ${w}`,
    pasteTooLarge: "Bild zu groß (max. 10 MB)",
    reconnecting: "\r\n\x1b[36m[verbinde erneut…]\x1b[0m",
    linkMismatch: (url) => `Der Text dieses Links stimmt nicht mit seinem Ziel überein. Öffnen?\n\n${url}`,
    traceRecording: "\x1b[33m[Eingabe-Trace wird aufgezeichnet — alles, was in diesem Tab eingegeben wird, wird in einer Datei gespeichert. Keine Passwörter eingeben. Über die Befehlspalette beenden.]\x1b[0m\r\n",
    staleLogin: "\x1b[36m[Diese Sitzung wurde vor dem Abmelden gestartet und kann nicht fortgesetzt werden – eine neue wurde geöffnet]\x1b[0m\r\n",
  },
  vi: {
    sessionHandover: "\r\n\x1b[36m[phiên đã được bàn giao — tiếp tục trong cửa sổ mới]\x1b[0m",
    hostKeyMismatch: (host, port) =>
      `\r\n\x1b[31m[ssh] host key mismatch for ${host}:${port} — xem hộp thoại cảnh báo\x1b[0m`,
    firstContact: (host, port) =>
      `\r\n\x1b[33m[ssh] first contact with ${host}:${port} — xác minh dấu vân tay trong hộp thoại\x1b[0m`,
    passwordRequired: (user, host, port) =>
      `\r\n\x1b[33m[ssh] password required for ${user}@${host}:${port} — nhập mật khẩu trong hộp thoại\x1b[0m`,
    sshError: (msg) => `\r\n[ssh] ${msg}`,
    failedToStart: (err) => `\r\n[session] failed to start: ${err}`,
    historyPlaceholder: "Tìm trong lịch sử lệnh (Enter để chọn, ESC để hủy)",
    noHistoryMatch: "Không có lịch sử khớp",
    sessionClosed: "\r\n\x1b[33m[mất kết nối — nhấn Enter để kết nối lại]\x1b[0m",
    pasteUploading: "Đang tải ảnh lên máy chủ…",
    pasteUploaded: (p) => `Đã tải ảnh lên: ${p}`,
    pasteFailed: (w) => `Không tải ảnh lên được: ${w}`,
    pasteTooLarge: "Ảnh quá lớn (tối đa 10 MB)",
    reconnecting: "\r\n\x1b[36m[đang kết nối lại…]\x1b[0m",
    linkMismatch: (url) => `Văn bản của liên kết này không khớp với địa chỉ thật. Mở nó?\n\n${url}`,
    traceRecording: "\x1b[33m[Đang ghi vết nhập liệu — mọi thứ gõ trong tab này sẽ được lưu vào tệp. Đừng nhập mật khẩu. Dừng từ bảng lệnh.]\x1b[0m\r\n",
    staleLogin: "\x1b[36m[Phiên này bắt đầu trước khi bạn đăng xuất nên không thể nối lại — đã mở phiên mới]\x1b[0m\r\n",
  },
  id: {
    sessionHandover: "\r\n\x1b[36m[sesi diserahkan — lanjutkan di jendela baru]\x1b[0m",
    hostKeyMismatch: (host, port) =>
      `\r\n\x1b[31m[ssh] host key mismatch for ${host}:${port} — lihat dialog peringatan\x1b[0m`,
    firstContact: (host, port) =>
      `\r\n\x1b[33m[ssh] first contact with ${host}:${port} — verifikasi sidik jari di dialog\x1b[0m`,
    passwordRequired: (user, host, port) =>
      `\r\n\x1b[33m[ssh] password required for ${user}@${host}:${port} — masukkan kata sandi di dialog\x1b[0m`,
    sshError: (msg) => `\r\n[ssh] ${msg}`,
    failedToStart: (err) => `\r\n[session] failed to start: ${err}`,
    historyPlaceholder: "Cari riwayat perintah (Enter untuk memilih, ESC untuk membatalkan)",
    noHistoryMatch: "Tidak ada riwayat yang cocok",
    sessionClosed: "\r\n\x1b[33m[terputus — tekan Enter untuk menyambung ulang]\x1b[0m",
    pasteUploading: "Mengunggah gambar ke server…",
    pasteUploaded: (p) => `Gambar diunggah: ${p}`,
    pasteFailed: (w) => `Gagal mengunggah gambar: ${w}`,
    pasteTooLarge: "Gambar terlalu besar (maks. 10 MB)",
    reconnecting: "\r\n\x1b[36m[menyambung ulang…]\x1b[0m",
    linkMismatch: (url) => `Teks tautan ini tidak cocok dengan tujuannya. Buka?\n\n${url}`,
    traceRecording: "\x1b[33m[Merekam jejak input — semua yang diketik di tab ini disimpan ke file. Jangan mengetik kata sandi. Hentikan dari palet perintah.]\x1b[0m\r\n",
    staleLogin: "\x1b[36m[Sesi ini dimulai sebelum Anda keluar dari akun, jadi tidak bisa dilanjutkan — sesi baru dibuka]\x1b[0m\r\n",
  },
  hi: {
    sessionHandover: "\r\n\x1b[36m[सत्र सौंप दिया गया — नई विंडो में जारी रखें]\x1b[0m",
    hostKeyMismatch: (host, port) =>
      `\r\n\x1b[31m[ssh] host key mismatch for ${host}:${port} — चेतावनी संवाद देखें\x1b[0m`,
    firstContact: (host, port) =>
      `\r\n\x1b[33m[ssh] first contact with ${host}:${port} — संवाद में फ़िंगरप्रिंट सत्यापित करें\x1b[0m`,
    passwordRequired: (user, host, port) =>
      `\r\n\x1b[33m[ssh] password required for ${user}@${host}:${port} — संवाद में पासवर्ड दर्ज करें\x1b[0m`,
    sshError: (msg) => `\r\n[ssh] ${msg}`,
    failedToStart: (err) => `\r\n[session] failed to start: ${err}`,
    historyPlaceholder: "कमांड इतिहास खोजें (चुनने के लिए Enter, रद्द करने के लिए ESC)",
    noHistoryMatch: "कोई मेल खाता इतिहास नहीं",
    sessionClosed: "\r\n\x1b[33m[कनेक्शन टूट गया — पुनः जोड़ने के लिए Enter दबाएं]\x1b[0m",
    pasteUploading: "छवि सर्वर पर अपलोड हो रही है…",
    pasteUploaded: (p) => `छवि अपलोड हुई: ${p}`,
    pasteFailed: (w) => `छवि अपलोड नहीं हो सकी: ${w}`,
    pasteTooLarge: "छवि बहुत बड़ी है (10 MB तक)",
    reconnecting: "\r\n\x1b[36m[पुनः जोड़ रहा है…]\x1b[0m",
    linkMismatch: (url) => `इस लिंक का टेक्स्ट उसके असली पते से मेल नहीं खाता। खोलें?\n\n${url}`,
    traceRecording: "\x1b[33m[इनपुट ट्रेस रिकॉर्ड हो रहा है — इस टैब में टाइप की गई हर चीज़ फ़ाइल में सहेजी जाती है। पासवर्ड न टाइप करें। कमांड पैलेट से रोकें।]\x1b[0m\r\n",
    staleLogin: "\x1b[36m[यह सेशन लॉग आउट से पहले शुरू हुआ था, इसलिए जारी नहीं रखा जा सका — नया सेशन खोला गया]\x1b[0m\r\n",
  },
};

// 우클릭 컨텍스트 메뉴 + 검색 라벨.
const CTX_STR: LangDict<{
  copy: string;
  paste: string;
  selectAll: string;
  clear: string;
  searchPlaceholder: string;
}> = {
  en: { copy: "Copy", paste: "Paste", selectAll: "Select all", clear: "Clear", searchPlaceholder: "Find in terminal" },
  ko: { copy: "복사", paste: "붙여넣기", selectAll: "전체 선택", clear: "지우기", searchPlaceholder: "터미널에서 찾기" },
  es: { copy: "Copiar", paste: "Pegar", selectAll: "Seleccionar todo", clear: "Limpiar", searchPlaceholder: "Buscar en el terminal" },
  zh: { copy: "复制", paste: "粘贴", selectAll: "全选", clear: "清屏", searchPlaceholder: "在终端中查找" },
  ja: { copy: "コピー", paste: "貼り付け", selectAll: "すべて選択", clear: "クリア", searchPlaceholder: "ターミナル内を検索" },
  ru: { copy: "Копировать", paste: "Вставить", selectAll: "Выделить всё", clear: "Очистить", searchPlaceholder: "Поиск в терминале" },
  fr: { copy: "Copier", paste: "Coller", selectAll: "Tout sélectionner", clear: "Effacer", searchPlaceholder: "Rechercher dans le terminal" },
  de: { copy: "Kopieren", paste: "Einfügen", selectAll: "Alles auswählen", clear: "Leeren", searchPlaceholder: "Im Terminal suchen" },
  vi: { copy: "Sao chép", paste: "Dán", selectAll: "Chọn tất cả", clear: "Xóa", searchPlaceholder: "Tìm trong terminal" },
  id: { copy: "Salin", paste: "Tempel", selectAll: "Pilih semua", clear: "Bersihkan", searchPlaceholder: "Cari di terminal" },
  hi: { copy: "कॉपी", paste: "पेस्ट", selectAll: "सभी चुनें", clear: "साफ़ करें", searchPlaceholder: "टर्मिनल में खोजें" },
};

type OutputPayload = {
  session_id: string;
  data_b64: string;
};

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

// OSC 8 하이퍼링크 (#156). 출력 프로그램이 대상 URL을 마음대로 정하므로 opener 기본 스코프와
// 같은 웹/메일 스킴만 연다 — file:·javascript:·사용자 정의 스킴(앱 실행) 등은 무시한다.
const OSC8_SCHEMES = new Set(["http:", "https:", "mailto:"]);

function osc8Allowed(uri: string): boolean {
  try {
    return OSC8_SCHEMES.has(new URL(uri).protocol);
  } catch {
    return false;
  }
}

// 표시 텍스트가 대상 URL 자체(스킴·끝 슬래시 생략 허용)면 기만 링크가 아니다.
// 아니면(`[문서](https://evil…)` 류) 열기 전에 실제 주소를 보여주고 확인받는다.
function osc8TextMatches(text: string, uri: string): boolean {
  const norm = (s: string) =>
    s.trim().replace(/^[a-z]+:(\/\/)?/i, "").replace(/\/$/, "").toLowerCase();
  return norm(text) === norm(uri);
}

/** 붙여넣기 이미지 확장자 (#192). */
const PASTE_EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
};

function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

// OSC 133 커맨드 블록 배지를 해당 명령 줄에 decoration으로 단다.
// 상태 배지(✓/✗+시간) 클릭 = 블록 출력 복사, ✨ 클릭 = 그 블록을 AI에 질문.
type Commands = {
  spawnCmd: string;
  writeCmd: string;
  resizeCmd: string;
  killCmd: string;
  outputEvent: string;
  spawnArgs: (cols: number, rows: number) => Record<string, unknown>;
};

// 파일 브라우저 cwd 동기화를 원하는 사용자가 원격 ~/.bashrc(zsh는 ~/.zshrc)에 직접 넣을 수
// 있는 OSC 7 훅. 우리는 더 이상 런타임 주입하지 않고(프롬프트 잔상 유발), 수신 핸들러만 둔다.
//   __wt7(){ printf '\033]7;file://%s\007' "$PWD"; }
//   if [ -n "$ZSH_VERSION" ]; then precmd_functions+=(__wt7); else PROMPT_COMMAND="__wt7;$PROMPT_COMMAND"; fi

// 로그아웃 전에 뜬 데몬을 정리하고 새로 띄웠는가 (#205). 복원 탭이 다시 붙지 못했을 때만 묻는다.
function daemonReplacedStale(): Promise<boolean> {
  return invoke<boolean>("daemon_replaced_stale").then(
    (v) => v === true,
    () => false,
  );
}

function commandsFor(
  source: TerminalSource,
  password?: string,
  defaultCwd?: string,
  restoreSessionId?: string,
): Commands {
  if (source.kind === "local") {
    return {
      spawnCmd: "pty_spawn",
      writeCmd: "pty_write",
      resizeCmd: "pty_resize",
      killCmd: "pty_kill",
      outputEvent: "pty:output",
      // 세션 복원(#90)의 저장 cwd가 우선, 없으면 설정의 기본 시작 폴더(#91), 없으면 홈.
      // attach(#153): 이전 실행의 세션 id — 세션 데몬에 아직 살아있으면 새로 스폰하지 않고
      // 그 세션에 다시 붙는다(반환된 id가 힌트와 같으면 재attach된 것).
      spawnArgs: (cols, rows) => ({
        args: {
          cols,
          rows,
          cwd: source.cwd ?? (defaultCwd || null),
          attach: restoreSessionId ?? null,
        },
      }),
    };
  }
  return {
    spawnCmd: "ssh_connect",
    writeCmd: "ssh_write",
    resizeCmd: "ssh_resize",
    killCmd: "ssh_kill",
    outputEvent: "ssh:output",
    spawnArgs: (cols, rows) => ({
      args: {
        hostId: source.hostId,
        cols,
        rows,
        ...(password !== undefined ? { password } : {}),
        // 재attach 힌트(#160): 세션 데몬에 이 SSH 세션이 살아 있으면 새로 접속하지 않는다.
        attach: restoreSessionId ?? null,
      },
    }),
  };
}

/** POSIX 셸 단일 인용(#152 재접속 cd 주입용). 경로 내 작은따옴표는 '\'' 로 이스케이프. */
function shQuote(p: string): string {
  return `'${p.replace(/'/g, `'\\''`)}'`;
}

interface Props {
  source: TerminalSource;
  /** SSH spawn에서 구조화된 에러를 받으면 호출. 모달 띄우는 용도. */
  onSshError?: (err: SshConnectError) => void;
  /** SSH 연결 성공 시 한 번 호출. App이 password 저장 여부 결정 등에 사용.
   *  App이 이 세션에 tmux attach를 보냈으면 true를 돌려준다(#173). */
  onSshConnected?: () => boolean | void;
  /** 재시도 트리거. 값이 바뀌면 effect가 다시 실행되어 새로 spawn. */
  retryNonce?: number;
  /** PasswordPrompt 인증의 즉석 password. 모달 입력 후 retryNonce와 함께 전달. */
  password?: string;
  /** 이 터미널이 속한 pane(leaf) id. terminalRegistry 등록 키로 사용. */
  paneId?: string;
  /** 터미널 폰트/테마 설정. 변경 시 런타임으로 반영. */
  termSettings: TerminalSettings;
  /** spawn 성공 시 sessionId 보고 (세션 인계용 — App이 leafId→sessionId 보관). */
  onSession?: (sessionId: string) => void;
  /** 이전 실행에서 이 leaf가 쓰던 세션 id (#153). 세션 데몬에 아직 살아있으면
   *  새 spawn 대신 그 세션에 재attach되고 스크롤백이 재생된다. */
  restoreSessionId?: string;
  /** 세션 인계: 있으면 새 spawn 대신 이 기존 sessionId에 attach (listen + write/resize). */
  attachSessionId?: string;
  /** 세션 인계: 분리 직전 원본 화면 스냅샷(ANSI). attach 시 먼저 복원해 이전 화면을 보존. */
  attachScreen?: string;
}

export function Terminal({
  source,
  restoreSessionId,
  onSshError,
  onSshConnected,
  retryNonce = 0,
  password,
  paneId,
  termSettings,
  onSession,
  attachSessionId,
  attachScreen,
}: Props) {
  const t = useT(STR);
  // effect 의존성을 바꾸지 않도록 현재 언어 문자열을 ref로 들고 다닌다.
  const tRef = useRef(t);
  tRef.current = t;
  const containerRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<XTerm | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const searchRef = useRef<SearchAddon | null>(null);
  // 터미널 검색(⌘F) 오버레이 표시 여부.
  const [searchOpen, setSearchOpen] = useState(false);
  // 첫 마운트 시점의 설정으로 생성하고, 이후 변경은 아래 별도 effect가 런타임 반영.
  const initialSettings = useRef(termSettings);
  // 대체 화면 휠→화살표 변환 토글 (휠 핸들러가 최신 값을 읽도록 ref로).
  const altWheelRef = useRef(termSettings.altScreenWheelScroll);
  altWheelRef.current = termSettings.altScreenWheelScroll;

  // 명령 히스토리 / 인라인 자동완성 (S-051/053)
  const lineBufRef = useRef("");
  // 비밀번호 프롬프트 감지 (#118): sudo/ssh 등의 비밀번호·passphrase 입력은 에코가 꺼져
  // 화면엔 안 보이지만, 입력 추적은 키 기준이라 그대로 히스토리/자동완성에 들어가 누출된다.
  // 출력 끝이 비밀번호 프롬프트면 이 플래그를 켜고, 그 라인은 기록/제안에서 제외한다.
  const passwordModeRef = useRef(false);
  const outTailRef = useRef("");
  const suggestionRef = useRef<string | null>(null);
  const [suggestion, setSuggestion] = useState<string | null>(null);
  const [historySearch, setHistorySearch] = useState(false);
  // 우클릭 컨텍스트 메뉴 (복사/붙여넣기/전체선택/지우기).
  const ctx = useT(CTX_STR);
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number } | null>(null);
  // 세션에 입력을 보내는 함수 (Ctrl-R 선택 / 제안 수락에서 사용). effect에서 채움.
  const sendToSessionRef = useRef<((text: string) => void) | null>(null);
  // SSH 탭 이미지 붙여넣기(#192) — 우클릭 메뉴(effect 밖)에서도 쓰게.
  const pasteImageRef = useRef<((b: Blob) => Promise<void>) | null>(null);
  // 세션 로깅 (#65). 설정 토글에 따라 생성/해제, 출력 핸들러가 ref로 참조.
  const loggerRef = useRef<SessionLogger | null>(null);

  const sourceKey =
    source.kind === "local" ? "local" : `ssh:${source.hostId}`;

  // 로깅 on/off 런타임 반영. 켜져 있으면 세션별 로거 생성, 꺼지면 flush 후 해제.
  useEffect(() => {
    if (termSettings.logging) {
      if (!loggerRef.current) {
        const label = source.kind === "local" ? "local" : `ssh-${source.hostId}`;
        loggerRef.current = new SessionLogger(termSettings.logDir, label);
      }
    } else if (loggerRef.current) {
      loggerRef.current.dispose();
      loggerRef.current = null;
    }
  }, [termSettings.logging, termSettings.logDir, source]);

  // 언마운트 시 남은 버퍼를 flush.
  useEffect(
    () => () => {
      loggerRef.current?.dispose();
      loggerRef.current = null;
    },
    [],
  );

  useEffect(() => {
    if (!containerRef.current) return;

    const s = initialSettings.current;
    const term = new XTerm({
      fontFamily: s.fontFamily,
      fontSize: s.fontSize,
      cursorBlink: s.cursorBlink,
      scrollback: s.scrollback,
      theme: TERMINAL_THEMES[s.theme],
      // 명령 배지(OSC 133)가 쓰는 registerDecoration/registerMarker는 xterm의 proposed API라
      // 이 옵션이 없으면 호출 시 예외가 발생해 출력 파서가 멈춘다(명령 실행 직후 화면이 멈추는
      // 현상). @xterm/xterm 6.0.0이 이를 enforce한다.
      allowProposedApi: true,
      // (#190) 설정에서 켜면 ⌥+키가 ESC+키(Meta)를 보낸다 — Claude Code의 ⌥+Enter 줄바꿈 등.
      macOptionIsMeta: s.optionAsMeta,
      // ⌥(Option)+드래그로 **마우스 리포팅을 무시하고** 로컬 선택을 강제한다 (#154).
      // 원격 앱이 마우스 트래킹을 켜면(tmux 마우스 on, vim, htop, Claude Code/Gemini TUI 등)
      // xterm의 mousedown이 `areMouseEventsActive && !shouldForceSelection(e)`에서 이벤트를
      // 원격으로 넘겨버려 선택이 아예 시작되지 않는다 → ⌘C도 복사할 게 없다.
      // shouldForceSelection은 mac에서 `altKey && macOptionClickForcesSelection`인데 이 옵션의
      // 기본값이 false라, 켜주지 않으면 **macOS에는 빠져나갈 제스처가 하나도 없다**
      // (Windows/Linux는 shiftKey 분기라 옵션 없이도 Shift+드래그가 동작한다).
      // Terminal.app·iTerm2와 같은 관례. 마우스 리포팅이 꺼져 있을 땐 이 분기를 타지 않으므로
      // altClickMovesCursor(⌥+클릭 커서 이동)에는 영향이 없다.
      macOptionClickForcesSelection: true,
      // OSC 8 하이퍼링크 (#156). 지정하지 않으면 xterm 기본 동작(window.confirm +
      // window.open)이 스킴 검사 없이 Tauri 웹뷰 안에서 링크를 연다. activate의 두 번째
      // 인자는 표시 텍스트가 아니라 **대상 URI**라, 표시 텍스트는 range로 버퍼에서 읽는다.
      linkHandler: {
        allowNonHttpProtocols: true, // mailto: 전달용 — 실제 허용 여부는 osc8Allowed가 판정
        activate: (_event, uri, range) => {
          if (!osc8Allowed(uri)) return;
          const buf = term.buffer.active;
          let text = "";
          for (let y = range.start.y; y <= range.end.y; y++) {
            const startX = y === range.start.y ? range.start.x - 1 : 0;
            const endX = y === range.end.y ? range.end.x : undefined;
            text += buf.getLine(y - 1)?.translateToString(true, startX, endX) ?? "";
          }
          const open = () => void openUrl(uri).catch(() => {});
          if (osc8TextMatches(text, uri)) open();
          else
            void confirm(tRef.current.linkMismatch(uri), { kind: "warning" })
              .then((ok) => ok && open())
              .catch(() => {});
        },
      },
    });
    termRef.current = term;
    const fit = new FitAddon();
    fitRef.current = fit;
    term.loadAddon(fit);
    const serializeAddon = new SerializeAddon();
    term.loadAddon(serializeAddon);
    // 스크롤백 검색(⌘F).
    const searchAddon = new SearchAddon();
    term.loadAddon(searchAddon);
    searchRef.current = searchAddon;
    // 출력의 URL을 클릭하면 기본 브라우저로 연다(Tauri opener).
    term.loadAddon(
      new WebLinksAddon((_event, uri) => {
        void openUrl(uri).catch(() => {});
      }),
    );
    term.open(containerRef.current);
    // 최신 macOS WKWebView의 인라인 예측 텍스트(작성 제안)를 끈다. 켜져 있으면 **영어 입력도**
    // IME 처리(keyCode 229, composition 이벤트는 없음)로 흘러 커스텀 미러가 개입하고, 예측
    // 텍스트가 textarea 값을 고쳐 쓰면서 미러 diff가 백스페이스+재전송 폭풍이 된다(M5에서
    // `df -h` 5타에 15글자+백스페이스 10개 전송 — GlitchTip 트레이스). 그 churn이 oh-my-zsh
    // 라인 재그리기와 얽혀 프롬프트에 실제 잔상 글자를 남긴다(#83 — net은 맞아 명령은 정상
    // 실행). xterm은 autocorrect/autocapitalize/spellcheck만 끄고 이 속성은 모른다.
    term.textarea?.setAttribute("writingsuggestions", "false");
    // 입력 트레이스 녹화(#158): 팔레트로 예약돼 있으면 이 새 터미널에서 시작하고, 입력 내용이
    // 파일로 저장된다는 사실을 화면에 알린다(PTY로는 안 보냄).
    // spawnFresh의 term.clear()가 이 줄을 지우므로 거기서 한 번 더 쓴다(실기기 확인).
    const traceNotice = maybeStartTraceRecording(term.textarea, paneId);
    if (traceNotice) term.write(tRef.current.traceRecording);
    // WebGL 렌더러(GPU 가속). 컨텍스트 손실/실패 시 dispose하면 xterm이 자동으로 DOM
    // 렌더러로 폴백한다. (#83 잔상 수정 시도로 도입했으나 원인은 렌더러가 아니라 위
    // writingsuggestions였다 — 성능 이점이 있어 유지.)
    // 윈도우 디스플레이 배율 125%/150%/175%처럼 devicePixelRatio가 소수면 WebGL 렌더러가
    // 셀 높이를 정수 픽셀로 반올림하며 커서 레이어와 글자 레이어가 세로로 어긋나, 커서가
    // 글자 위/아래에 그려진다(150%에서 제보). 소수 DPR에선 GPU 가속을 포기하고 기본 DOM
    // 렌더러(CSS 기반 → 커서가 글자와 정렬)로 둔다. 정수 DPR(맥 Retina=2·일반=1, 윈도우
    // 100%/200%)에선 WebGL 유지. (정수가 아니면 isInteger=false → DOM.)
    const dprIntegral = Number.isInteger(window.devicePixelRatio || 1);
    if (dprIntegral) {
      try {
        const webgl = new WebglAddon();
        webgl.onContextLoss(() => {
          webgl.dispose();
        });
        term.loadAddon(webgl);
      } catch {
        // WebGL 미지원 환경 — 기본 DOM 렌더러 유지.
      }
    }
    // 컨테이너에 실제 크기가 있을 때만 fit(0 크기면 cols/rows가 최소로 줄어 spawn 크기가 깨짐).
    if (
      containerRef.current.clientWidth >= 8 &&
      containerRef.current.clientHeight >= 8
    ) {
      fit.fit();
    }

    const cmds = commandsFor(
      source,
      password,
      initialSettings.current.startDir,
      restoreSessionId,
    );
    let sessionId: string | null = null;
    // (#174) 다시 붙을 때 재생하는 옛 출력에는 프로그램이 예전에 보낸 터미널 질의(예: tmux 시작 때의
    // 장치 속성 질의 ESC[c, ESC[>c)가 들어 있다. xterm이 그 질의에 다시 답하면 onData가 답을 살아
    // 있는 세션에 보내 실행 중인 프로그램에 입력된다. 재생분을 해석하는 동안에는 보내지 않는다.
    // (#193) 재생 중에는 옛 출력이 다시 일으키는 일(질의 응답·클립보드 쓰기·알림·벨·에이전트 상태 알림)을
    // 하지 않는다. 에이전트 상태는 다 읽은 뒤 마지막 것만 알린다.
    let replaying = 0;
    const replay = (data: string | Uint8Array, done?: () => void) => {
      replaying++;
      term.write(data, () => {
        replaying--;
        if (replaying === 0) flushReplayedAgent();
        done?.();
      });
    };
    let unlistenOutput: UnlistenFn | null = null;
    // (#180, #187) AI 에이전트 상태 — 출력이 오면 잠시 뒤 보이는 화면에서 에이전트와 상태(일하는 중·
    // 입력 기다림·쉬는 중)를 읽는다(aiActivity.ts). 올라가는 쪽(→ 일하는 중·기다림)은 바로 알리고,
    // 내려가는 쪽(일하는 중 → 쉬는 중, 에이전트 → 없음)은 잠시 뒤 다시 봐서 그대로일 때만 알린다 —
    // 도구 호출 사이에 상태 줄이 잠깐 사라지거나 화면을 다시 그리는 순간 때문에 끝남이 튀지 않게.
    let agentNow: AgentScan | null = null;
    let aiScanTimer = 0;
    let aiSettleTimer = 0;
    // 셸 통합(OSC 133)이 있는 패널에서 셸이 프롬프트로 돌아왔으면(D 뒤, 다음 C 전) 전면 프로그램이
    // 없다 — 화면에 에이전트 입력 상자가 그대로 남아 있어도(지우지 못하고 끝난 경우) 에이전트가 아니다.
    // 통합이 없는 패널(SSH 등)은 화면 판정만 쓴다.
    let shellAtPrompt = false;
    // (#189) 에이전트가 OSC 7501로 상태를 알려 오는 동안은 그 보고를 믿고 화면 판정을 쉰다
    // (tmux 밖의 Claude Code 2.1.295+). state=clear·셸 프롬프트 복귀(OSC 133 D)에서 끝난다.
    let oscActive = false;
    let agentProgress: number | null = null;
    let publishedProgress: number | null = null;
    let replayedAgent: { next: AgentScan | null } | null = null;
    const publishAgent = (next: AgentScan | null) => {
      if (replaying > 0) {
        replayedAgent = { next }; // (#193) 재생한 옛 상태 보고 — 끝나고 마지막 것만
        return;
      }
      const progress = next ? agentProgress : null;
      if (next?.agent === agentNow?.agent && next?.state === agentNow?.state && progress === publishedProgress) return;
      agentNow = next;
      publishedProgress = progress;
      emitAgentStatus({ paneId: paneId ?? "", agent: next?.agent ?? null, state: next?.state ?? null, progress });
    };
    function flushReplayedAgent() {
      if (!replayedAgent) return;
      const { next } = replayedAgent;
      replayedAgent = null;
      publishAgent(next);
    }
    // (#202) SSH 탭이 붙은 tmux 세션 — 대체 화면의 tmux 상태줄과, tmux를 떠난 뒤 남는 `[detached …]`·
    // `[exited]`를 App에 알린다. App이 서버 세션 목록과 맞춰 기억하고, 재접속·재시작 때 다시 붙인다.
    // 상태줄 오른쪽 시계는 1분마다 바뀌므로 왼쪽(세션 이름) 부분이 바뀔 때만 알린다.
    let tmuxInside = false;
    let tmuxKey: string | null = null;
    let tmuxLeftCheckUntil = 0;
    const tmuxScan = () => {
      if (source.kind !== "ssh" || !paneId || replaying > 0) return;
      const b = term.buffer.active;
      const row = (i: number) => b.getLine(b.baseY + i)?.translateToString(true) ?? "";
      if (b.type === "alternate") {
        const st = tmuxStatusLine([row(0), row(term.rows - 1)]);
        if (!st) return;
        tmuxInside = true;
        tmuxLeftCheckUntil = 0;
        const key = /^\[[^\]\s]*\]/.exec(st)?.[0] ?? st.split(" ")[0];
        if (key === tmuxKey) return;
        tmuxKey = key;
        emitTmuxScreen({ paneId, status: st });
        return;
      }
      // 대체 화면을 막 벗어났다 — 떠남 표시는 다음 출력에 올 수 있어 잠시 더 본다.
      if (tmuxInside) {
        tmuxInside = false;
        tmuxKey = null;
        tmuxLeftCheckUntil = Date.now() + 5000;
      }
      if (!tmuxLeftCheckUntil) return;
      if (Date.now() > tmuxLeftCheckUntil) {
        tmuxLeftCheckUntil = 0;
        return;
      }
      const lines: string[] = [];
      for (let i = 0; i < term.rows; i++) lines.push(row(i));
      if (tmuxLeftMarker(lines)) {
        tmuxLeftCheckUntil = 0;
        emitTmuxScreen({ paneId, left: true });
      }
    };
    const aiScan = (settled = false) => {
      aiScanTimer = 0;
      try {
        tmuxScan();
      } catch {
        /* 화면 읽기 실패는 무시 — tmux 기억만 건너뛴다 */
      }
      if (oscActive) return;
      let next: AgentScan | null;
      try {
        // 보이는 화면 전체(스크롤해 올려 봐도 판정은 맨 아래 화면 기준).
        const b = term.buffer.active;
        const lines: string[] = [];
        for (let i = b.baseY; i < b.baseY + term.rows; i++) {
          lines.push(b.getLine(i)?.translateToString(true) ?? "");
        }
        next = shellAtPrompt ? null : scanAgent(lines);
      } catch {
        return;
      }
      const lower =
        agentNow !== null && (next === null || (agentNow.state === "working" && next.state === "idle"));
      if (!lower || settled) {
        clearTimeout(aiSettleTimer);
        aiSettleTimer = 0;
        publishAgent(next);
      } else if (!aiSettleTimer) {
        aiSettleTimer = window.setTimeout(
          () => {
            aiSettleTimer = 0;
            aiScan(true);
          },
          next === null ? 3000 : 1500,
        );
      }
    };
    const scheduleAiScan = () => {
      if (!aiScanTimer) aiScanTimer = window.setTimeout(aiScan, 300);
    };
    // OSC 7로 추적하는 셸 현재 작업 디렉토리 (파일 브라우저 시작 위치용).
    let currentCwd: string | null = null;
    // (#152) 재접속 시 마지막 원격 위치로 복귀하기 위한 캐시. 연결이 끊기면 원격을 조회할 수
    // 없으므로 살아있는 동안 최신 cwd를 계속 기억해 둔다. 출처는 둘: OSC7(rc 훅이 있으면 즉시),
    // 그리고 입력이 잦아든 뒤의 백엔드 ssh_remote_cwd(/proc 조회, 훅 불필요). 최신값을 유지한다.
    let lastKnownCwd: string | null = null;
    let cwdProbeTimer: ReturnType<typeof setTimeout> | null = null;
    let cwdProbeInFlight = false;
    let lastCwdProbe = 0;
    // 명령 실행(Enter) 후 잠시 뒤 원격 cwd를 한 번 갱신한다. 디바운스+최소 간격으로 과다 조회를
    // 막는다(상시 폴링 아님). SSH 세션에서만 동작.
    const scheduleCwdProbe = () => {
      if (source.kind !== "ssh") return;
      if (cwdProbeTimer) clearTimeout(cwdProbeTimer);
      cwdProbeTimer = setTimeout(() => {
        cwdProbeTimer = null;
        const sid = sessionId;
        if (!sid || cwdProbeInFlight) return;
        const now = Date.now();
        if (now - lastCwdProbe < 3000) return;
        lastCwdProbe = now;
        cwdProbeInFlight = true;
        void invoke<string | null>("ssh_remote_cwd", { sessionId: sid })
          .then((d) => {
            if (d) lastKnownCwd = d;
          })
          .catch(() => {})
          .finally(() => {
            cwdProbeInFlight = false;
          });
      }, 1500);
    };
    // 셸이 디렉토리 변경 시 `\e]7;file://host/path\a`를 출력하면 여기서 잡는다.
    term.parser.registerOscHandler(7, (payload) => {
      // payload 예: "file:///home/user" 또는 "file://host/home/user"
      const m = /^file:\/\/[^/]*(\/.*)$/.exec(payload);
      if (m) {
        try {
          currentCwd = decodeURIComponent(m[1]);
        } catch {
          currentCwd = m[1];
        }
        lastKnownCwd = currentCwd; // (#152) OSC7 값이 오면 재접속 복귀용 캐시도 갱신.
      }
      return true; // 처리 완료(false면 xterm 파서가 잔여 처리로 다음 출력을 삼킬 수 있음)
    });

    // OSC 52: 앱이 클립보드에 복사(`\e]52;c;<base64>\a`). tmux(set-clipboard on)/vim 등이
    // copy 시 이 시퀀스를 보내면 시스템 클립보드에 반영한다. 보안상 쓰기만 허용하고
    // 읽기 요청("?")은 무시한다(원격이 클립보드를 읽지 못하게).
    term.parser.registerOscHandler(52, (payload) => {
      const semi = payload.indexOf(";");
      if (semi < 0) return true;
      const data = payload.slice(semi + 1); // 셀렉션(c/p/...) 다음의 base64
      if (data === "" || data === "?") return true; // 읽기 요청 — 응답 안 함
      if (replaying > 0) return true; // 재생한 옛 복사로 지금 클립보드를 덮지 않는다 (#193)
      try {
        const text = new TextDecoder().decode(base64ToBytes(data));
        if (text) void copyText(text);
      } catch {
        // 잘못된 base64 등은 무시.
      }
      return true; // 처리 완료
    });

    // OSC 133 셸 시맨틱 통합: 명령 시작(C)·종료(D;exit)를 받아 명령별 종료코드·실행시간 배지.
    // (로컬 zsh는 spawn 시 ZDOTDIR로 훅 주입됨. SSH/기타 셸은 사용자가 rc에 넣으면 동작.)
    let cmdStart = 0;
    let cMarker: IMarker | undefined;
    const cmdMarkers: IMarker[] = []; // ⌘↑/↓ 명령 점프용.
    term.parser.registerOscHandler(133, (payload) => {
      // 배지/마커는 proposed API라 예외가 날 수 있다 — 한 번의 실패가 xterm 출력 파서를
      // 멈춰 이후 모든 출력이 안 그려지는 일이 없도록 핸들러 전체를 가드한다.
      try {
      const kind = payload[0];
      if (kind === "C") {
        shellAtPrompt = false; // (#187)
        cmdStart = Date.now();
        cMarker = term.registerMarker(0);
      } else if (kind === "D") {
        // 명령이 끝났다 = 그 안에서 돌던 에이전트도 끝났다(#187). 바로 목록에서 내린다.
        shellAtPrompt = true;
        oscActive = false; // (#189)
        agentProgress = null;
        clearTimeout(aiSettleTimer);
        aiSettleTimer = 0;
        publishAgent(null);
        const exit = parseInt(payload.split(";")[1] ?? "", 10);
        if (cmdStart && replaying === 0) {
          emitCommandDone({
            paneId: paneId ?? "",
            durationMs: Date.now() - cmdStart,
            exit: isNaN(exit) ? 0 : exit,
          });
        }
        // 명령 배지(✓/✗·시간) 표시는 비활성화됨(사용자 요청). 마커만 남겨 ⌘↑/↓ 명령 점프에 쓴다.
        if (cMarker) cmdMarkers.push(cMarker);
        cmdStart = 0;
        cMarker = undefined;
      }
      } catch {
        // 배지 실패는 무시 — 출력 표시가 멈추지 않게 한다.
      }
      return true;
    });

    // (#189) 에이전트 표준 신호(agentSignals.ts). 화면 판정을 보완한다.
    // OSC 7501 — Claude Code 상태. 지원 여부 질의에 답해야 보내기 시작한다.
    term.parser.registerOscHandler(7501, (payload) => {
      const s = parseProgramStatus(payload);
      if (s === "probe") {
        // 재생한 옛 질의에 답하면 그 답이 지금 돌고 있는 프로그램(셸 등)에 입력된다 (#193).
        if (replaying === 0) writeToSession("\x1b]7501;?\x1b\\");
        return true;
      }
      if (!s || s.id) return true; // 하위 작업(id 있음)은 따로 두지 않는다
      clearTimeout(aiSettleTimer);
      aiSettleTimer = 0;
      if (s.state === "clear") {
        oscActive = false;
        agentProgress = null;
        publishAgent(null);
        return true;
      }
      const scan = programStatusToScan(s);
      if (!scan) return true;
      oscActive = true;
      shellAtPrompt = false;
      agentProgress = scan.state === "idle" ? null : (s.progress ?? null);
      publishAgent(scan);
      return true;
    });
    // OSC 9 — ConEmu 진행률(9;4) 또는 iTerm2식 알림 글.
    term.parser.registerOscHandler(9, (payload) => {
      const r = parseOsc9(payload);
      if (!r) return true;
      if ("notice" in r) {
        if (replaying === 0) emitPaneNotice({ paneId: paneId ?? "", ...r.notice });
      } else if (agentNow) {
        agentProgress = r.progress.state === 0 || r.progress.value === null ? null : r.progress.value;
        publishAgent(agentNow);
      }
      return true;
    });
    // OSC 777 — `notify;제목;본문`.
    term.parser.registerOscHandler(777, (payload) => {
      const n = parseOsc777(payload);
      if (n && replaying === 0) emitPaneNotice({ paneId: paneId ?? "", ...n });
      return true;
    });
    // OSC 99 — kitty 알림(조각을 모은다).
    const osc99 = new Osc99Collector();
    term.parser.registerOscHandler(99, (payload) => {
      const n = osc99.feed(payload);
      if (n && replaying === 0) emitPaneNotice({ paneId: paneId ?? "", ...n });
      return true;
    });
    // 벨 — 뒤쪽 탭이면 App이 알림 점을 붙인다.
    const onBellDisposable = term.onBell(() => {
      if (replaying === 0) emitPaneNotice({ paneId: paneId ?? "" });
    });

    // 대체화면 TUI(vim/tmux/Claude Code 등)가 마우스 추적 모드를 켠 뒤 끄지 않고 종료하면,
    // 일반 셸 프롬프트에서 클릭/드래그 시 좌표가 텍스트로 찍힌다(`\e[<0;30;5M` 등이 셸로 감).
    // 일반 화면으로 복귀할 때 추적/포커스 리포팅 모드를 끈다(일반 셸은 안 쓰므로 안전).
    const onBufChange = term.buffer.onBufferChange((b) => {
      if (b.type === "normal") {
        term.write(
          "\x1b[?1000l\x1b[?1002l\x1b[?1003l\x1b[?1004l\x1b[?1005l\x1b[?1006l\x1b[?1015l",
        );
      } else {
        // 대체 화면(vim/Claude Code 등) 진입 시 잔여 인라인 제안을 즉시 비운다 (#110).
        lineBufRef.current = "";
        suggestionRef.current = null;
        setSuggestion(null);
      }
    });
    let disposed = false;

    const encoder = new TextEncoder();
    // 쓰기를 순서대로 직렬화한다. IME 미러는 "ㄱ" 다음 "\x7f가"처럼 연속 전송하는데,
    // await 없이 invoke를 발사하면 PTY 도착 순서가 뒤바뀌어(백스페이스가 먼저 가는 등)
    // 자모가 남는다. 프로미스 체인으로 직전 쓰기 완료 후 다음을 보낸다.
    let writeChain: Promise<unknown> = Promise.resolve();
    const writeToSession = (text: string) => {
      if (!sessionId) return;
      recordTracePty(term.textarea, text); // #158 — 녹화 중인 터미널만 쌓인다
      const dataB64 = bytesToBase64(encoder.encode(text));
      const sid = sessionId;
      writeChain = writeChain.then(() =>
        invoke(cmds.writeCmd, { sessionId: sid, dataB64 }).catch(() => {}),
      );
    };
    sendToSessionRef.current = writeToSession;

    // (#196) 세션 크기 바꿈은 하나씩, 늘 가장 최근 크기로 보낸다. pty_resize·ssh_resize는 비동기 명령이라
    // 기다리지 않고 연달아 보내면 백엔드에서 순서가 바뀔 수 있다 — 그러면 마지막에 적용된 크기가 앞선 작은
    // 크기가 되어, xterm은 넓은데 원격 tmux는 80x24 같은 크기로 화면 일부에만 그렸다. 앞 요청이 끝난 뒤
    // 다음을 보내고, 그 사이 쌓인 크기는 마지막 것 하나로 합친다. 끝난 세션의 거부는 예상된 일이다(#195).
    let resizeChain: Promise<void> = Promise.resolve();
    let resizeWanted: { sid: string; cols: number; rows: number } | null = null;
    const queueResize = (sid: string, cols: number, rows: number): Promise<void> => {
      resizeWanted = { sid, cols, rows };
      resizeChain = resizeChain.then(async () => {
        const r = resizeWanted;
        if (!r) return; // 더 최근 크기를 이미 보냈다
        resizeWanted = null;
        await invoke(cmds.resizeCmd, { sessionId: r.sid, cols: r.cols, rows: r.rows }).catch(() => {});
      });
      return resizeChain;
    };

    // (#193) 다시 붙은 세션에서 지금 돌고 있는 프로그램이 화면 전체를 다시 그리게 한다. 재생한 옛 출력은
    // 마지막 512KiB뿐이라, 바뀐 칸만 고쳐 그리는 프로그램(Claude Code 등)은 입력 상자 같은 부분이 빠진
    // 화면이 되고 에이전트 판정도 못 한다. 높이를 한 줄 줄였다 되돌리면 크기 바뀜 신호(SIGWINCH)를 받아
    // 다시 그린다(셸은 프롬프트만 제자리에 다시 그린다). 두 신호가 한 번으로 합쳐지면 프로그램이 크기
    // 변화를 못 보므로 잠깐 띄운다. 숨은 탭은 보일 때 실제 크기로 바뀌며 어차피 다시 그리므로 건너뛴다.
    const nudgeRedraw = (sid: string) => {
      const el = containerRef.current;
      if (!el || el.clientWidth < 8 || el.clientHeight < 8 || term.rows < 2) return;
      void queueResize(sid, term.cols, term.rows - 1).then(() => {
        setTimeout(() => {
          if (disposed || sessionId !== sid) return;
          void queueResize(sid, term.cols, term.rows);
        }, 150);
      });
    };

    // 한글/CJK IME 미러 상태 (자세한 설명은 아래 input 핸들러 참고).
    let imeActive = false;
    let imeSent = "";
    // (#147) 미러가 꺼진 사이(예: compositionend 후 80ms 네이티브 유예창에 첫 자모 229가
    // 통과된 경우) IME가 textarea에 넣었지만 PTY로는 전송되지 않은 내용이 있다는 표시.
    // 이 값을 미러 시작 기준선(imeSent)으로 삼으면 "이미 보낸 것"으로 오인돼, 다음 조합
    // 되감기의 \x7f가 화면의 엉뚱한 앞 글자를 지운다(실측 ring: sdfas → \x7f아 → sdfa아).
    let imeUnsynced = false;
    // (#159) textarea가 포커스를 잃었다 돌아오면 WebKit이 그 내용을 비울 수 있다. 미러 상태
    // (imeSent)만 남으면 다음 input에서 "빈 값 vs 보낸 값" diff가 이미 친 한글 전체를 \x7f로
    // 지운다(실기기 녹화: 한글 9자 뒤 ⌘Tab 왕복 → \x7f×10). 포커스를 잃으면 표시해 두고,
    // 다음 keydown(그 키가 값을 바꾸기 전)에 기준선을 현재 값으로 맞춘다 — 아무것도 보내지 않음.
    let mirrorFocusLost = false;
    // 최신 WKWebView(예: macOS M-시리즈 최신판)는 표준 composition 이벤트를 정상 발생시킨다.
    // 그런 환경에선 xterm 네이티브 IME가 입력을 처리하므로 커스텀 미러를 꺼야 한다(둘 다
    // 입력을 보내 글자가 중복되는 버그 방지 — 최신 macOS는 영어 입력도 인라인 예측 텍스트로
    // composition을 거친다). compositionstart가 한 번이라도 관찰되면 true로 고정된다.
    // **macOS 한정**: Windows(WebView2)·Linux(WebKitGTK)는 원래부터 composition 이벤트를
    // 발생시키지만 거기선 커스텀 미러가 한글 입력을 담당한다. 네이티브로 넘기면 Windows에서
    // 한글이 전혀 입력되지 않으므로(#83 회귀), 이 바이패스는 macOS에서만 적용한다.
    // 커스텀 IME 미러는 **macOS(229-only WKWebView) 전용**이다(아래 input 핸들러 설명 참고).
    // Windows(WebView2)·Linux(WebKitGTK)는 표준 composition 이벤트로 xterm이 네이티브 IME를
    // 직접 처리하므로 미러를 끈다(#88). nativeComposition은 **조합이 진행 중인 동안만** true:
    // 영구 latch로 두면 악센트 길게 누르기/받아쓰기 같은 단발 composition 한 번에 미러가
    // 영영 꺼져, 229-only 맥에서 그 순간부터 한글이 깨진다(재시작 전까지 — #83에서 실측).
    // UA가 아니라 실제 OS로 판별한다(#161) — iPadOS는 Mac UA를 보내 iPad가 미러 경로를 탔다.
    const isMacWebView = isMacOS();
    // iOS(iPad·iPhone) 한글 (#162): iOS 키보드는 composition 이벤트 없이, 자모 keydown(keyCode 0)
    // 뒤에 deleteContentBackward + insertText("하")로 앞 글자를 **바꿔치기**하며 조합한다(실측).
    // xterm은 keypress의 자모만 보내고 바꿔치기 input은 무시해 셸에 "ㅎㅏㄴ"이 갔다. textarea
    // 값 자체는 "한글"로 정확히 쌓이므로 macOS와 같은 미러(textarea diff → \x7f + 새 꼬리)로
    // 보낸다. 미러를 켜는 신호만 다르다: macOS는 keyCode 229, iOS는 한글 자모 keydown.
    const isIOSWebView = currentPlatform() === "ios";
    let nativeComposition = false;
    // 조합이 실제 진행 중인 동안(compositionstart~compositionend)만 true. nativeComposition은
    // composition 머신에서 영구 true로 고정되므로 "지금 조합 중"을 별도로 추적한다(#100 중복).
    let composing = false;
    // 조합을 커밋한 스페이스 keydown을 삼켰고, compositionend 후 공백 전송이 남아 있음(#140).
    let pendingComposedSpace = false;
    // 일부 macOS(특히 최신 M-시리즈 설치본)는 한글을 **표준 composition 이벤트로** 처리한다
    // — 이런 머신에선 xterm 네이티브 IME가 조합을 완벽히 다루므로 커스텀 미러는 순수 방해다
    // (미러가 음절 첫 229에서 잠깐 켜져 stray를 보내고, imeActive가 영어 전환 후까지 남아
    // Backspace를 삼킨다 — 실측 진단 nCS:15/n229:19/mirror:4, "한글 깨짐 + 삭제 안 됨").
    // compositionMachine이 true면 229는 항상 네이티브로 넘기고 미러를 절대 켜지 않는다.
    // 판별 신호: **한글을 커밋하는 composition**(compositionupdate/end의 data에 한글).
    // 229-only 머신(미러 필수)은 이 신호를 절대 만들지 않고(composition 자체가 없음),
    // 악센트 길게 누르기/받아쓰기 같은 단발 composition은 라틴 문자라 오검출되지 않는다 —
    // v0.14.3의 "단발 composition이 미러를 영영 꺼버림" 회귀를 피하는 핵심 구분점이다.
    const CMP_KEY = "wt.ime.cmp";
    // 래치를 각인할 환경 지문(#136): 앱 버전 + WebView UA(WebKit 버전 포함). A형(229-only)
    // ↔ B형(composition) 판정은 앱 업데이트(xterm/tauri 번들 변화)와 macOS WebView 업데이트
    // 양쪽에 따라 뒤집힌다. 그런데 wt.ime.cmp 래치는 그 변화를 넘어 살아남아, 옛 환경의
    // 판정을 새 환경에서 그대로 신뢰하면 한글이 깨진다("업데이트할 때마다 깨짐"의 근본).
    // 래치 저장 시 지문을 함께 쓰고, 지문이 다르면(=업데이트/OS변경) 옛 판정을 버리고 이
    // 세션에서 새로 감지한다. #133 자가치유는 백스톱으로 유지.
    const CMP_FP_KEY = "wt.ime.cmp.fp";
    const envFingerprint = `${__APP_VERSION__}|${navigator.userAgent}`;
    const HANGUL = /[ᄀ-ᇿ㄰-㆏가-힣]/;
    // "조합이 실제로 살아있다"는 신호(자가치유 비활성용, #136). 라틴 범위(ASCII+Latin-1+
    // Latin Extended-A/B, ~U+024F) 밖 문자가 조합 결과에 나타나면 = 한글·가나·한자 등을
    // 조합하는 진짜 IME 머신이다. 악센트 롱프레스(é)·받아쓰기 같은 라틴 단발 composition은
    // 여기 안 걸려 heal을 굶기지 않고(구 버그), 반대로 일본어/중국어 조합은 걸려 heal이
    // 오발동해 CJK 입력을 깨뜨리지 않는다(한글 전용으로 좁히면 생기는 회귀).
    const COMPOSED_ALIVE = /[^\u0000-\u024F]/;
    let compositionMachine = false;
    try {
      // 지문이 일치할 때만 래치를 신뢰한다. 지문이 없거나(구버전) 다르면(업데이트/OS변경)
      // 옛 판정을 버리고 미검출(A형 기본, 미러 준비)로 시작 → 첫 한글 조합에서
      // markCompositionMachine이 새 지문으로 다시 각인한다(#136).
      const stored = localStorage.getItem(CMP_KEY) === "1";
      const fpMatch = localStorage.getItem(CMP_FP_KEY) === envFingerprint;
      compositionMachine = stored && fpMatch;
      if (stored && !fpMatch) {
        localStorage.removeItem(CMP_KEY);
        localStorage.removeItem(CMP_FP_KEY);
      }
    } catch {
      /* 무시 */
    }
    // 래치 자가 복구(#133): macOS 업데이트/입력기 변경으로 같은 머신이 composition을 더는
    // 안 보내는 229-only로 회귀할 수 있다. 그런데 과거 latch(wt.ime.cmp=1)가 미러를 영구히
    // 차단해 한글 자모가 따로 입력된다(실측: n229=62, nCS=0, mirror=0). 이 세션에서 CS가
    // 한 번도 없는데 인쇄형 229 키가 쌓이면 latch를 지우고 미러로 복귀한다. 건강한 조합
    // 머신은 첫 자모에서 반드시 CS가 오므로(그때 csSeenSession=true) 오탐하지 않는다.
    let csSeenSession = false;
    let stale229 = 0;
    const healStaleCompositionLatch = () => {
      compositionMachine = false;
      stale229 = 0;
      try {
        localStorage.removeItem(CMP_KEY);
        localStorage.removeItem(CMP_FP_KEY);
      } catch {
        /* 무시 */
      }
      try {
        document.body.classList.remove("wt-native-ime");
      } catch {
        /* 무시 */
      }
    };
    const markCompositionMachine = (data: string | null) => {
      if (compositionMachine || !data || !HANGUL.test(data)) return;
      compositionMachine = true;
      // 미러가 마침 켜져 있었다면(음절 첫 229) 즉시 꺼서 stray 전송을 멈춘다.
      if (imeActive) resetIme();
      // composition-view 숨김 해제 — 조합 중 음절이 커서에 가려 안 보이지 않게(#100).
      try {
        document.body.classList.add("wt-native-ime");
      } catch {
        /* 무시 */
      }
      try {
        localStorage.setItem(CMP_KEY, "1");
        localStorage.setItem(CMP_FP_KEY, envFingerprint); // 현재 환경 지문으로 각인(#136).
      } catch {
        /* 무시 */
      }
    };

    // [진단 #83] IME 경로 카운터(구조만). 3초 입력 유휴 시 1회 전송 후 리셋.
    const imeDiag = {
      n229: 0,
      nCS: 0,
      nCU: 0,
      nCE: 0,
      onDataChars: 0,
      mirrorBs: 0,
      mirrorChars: 0,
      bsSuppressed: 0, // ASCII 다중 백스페이스 재작성 억제량 (이번 수정의 효과 지표)
    };
    let imeDiagTimer = 0;
    const scheduleImeDiag = () => {
      if (!isMacWebView) return;
      clearTimeout(imeDiagTimer);
      imeDiagTimer = window.setTimeout(() => {
        const any =
          imeDiag.n229 +
          imeDiag.nCS +
          imeDiag.nCU +
          imeDiag.nCE +
          imeDiag.onDataChars +
          imeDiag.mirrorChars +
          imeDiag.bsSuppressed;
        if (any === 0) return;
        // 로컬 누적 덤프 — 숫자 카운터만 localStorage에 합산한다(로컬 디버깅용). 예전에는
        // 여기서 입력·화면·출력 텍스트까지 GlitchTip으로 보냈다 — 비밀번호가 섞일 수 있어
        // 원격 전송은 없앴다(#177). 이 기기 밖으로 나가는 것은 없다.
        try {
          const k = "wt.ime.local-diag";
          const prev = JSON.parse(localStorage.getItem(k) ?? "{}") as Record<
            string,
            number
          >;
          const merged: Record<string, number> = { ...prev };
          for (const [key, v] of Object.entries(imeDiag)) {
            merged[key] = (merged[key] ?? 0) + v;
          }
          merged.at = Date.now();
          localStorage.setItem(k, JSON.stringify(merged));
        } catch {}
        imeDiag.n229 = imeDiag.nCS = imeDiag.nCU = imeDiag.nCE = 0;
        imeDiag.onDataChars = 0;
        imeDiag.mirrorBs = imeDiag.mirrorChars = imeDiag.bsSuppressed = 0;
      }, 3000);
    };

    const onDataDisposable = term.onData((rawData) => {
      if (!sessionId) return;
      if (replaying > 0) return; // 재생한 옛 질의에 대한 응답 (#174)
      // IME 미러 세션 중에는 xterm이 비동기로 보내는 (깨진) 데이터를 무시한다.
      // 한글 입력은 아래 textarea input 미러만 PTY로 보낸다.
      if (imeActive) return;
      // composition 머신: 조합 진행 중(Cs~Ce)의 onData는 정상 타이핑에선 발생하지 않는다
      // (xterm은 조합 중 onData를 보류하고 compositionend에서 한 번만 보낸다). 그런데 한/영
      // 전환 키(오른쪽 Cmd)를 조합 중에 누르면 그 음절이 조합 중 1회 + compositionend 1회로
      // 두 번 전송돼 중복된다(#100, seq 실측: ⌨Meta/93/c → →가 → Ce:가 → →가). 조합 진행
      // 중 전송은 버리고 compositionend 전송만 남겨 정확히 1회가 되게 한다.
      if (compositionMachine && composing) return;
      // macOS 인라인 예측 텍스트가 스페이스를 non-breaking space(U+00A0)로 커밋하는 문제(#100):
      // 셸(zsh ZLE)은 nbsp를 일반 칸으로 취급하지 않아 커서 열 계산이 터미널과 어긋나고,
      // 그 상태에서 Backspace를 누르면 지움이 엉뚱한 칸에 빈칸으로 떨어진다("백스페이스가
      // 스페이스처럼 동작"). 사용자가 스페이스를 친 것이므로 일반 스페이스로 정규화한다.
      const data = isMacWebView ? rawData.replace(/\u00a0/g, " ") : rawData;
      // (macOS **미러 경로 한정**) 단독 호환 자모(U+3130–U+318F: ㄱ, ㅏ 등)는 imeActive
      // 설정 직전 타이밍 틈에 xterm이 흘리는 조합 누수이므로 버린다. 단, composition 머신
      // (네이티브 IME)에서는 사용자가 진짜로 친 단독 자모(ㅇ, ㅏ)도 onData로 정상 커밋되므로
      // 버리면 안 된다 — 버리면 "ㅇㅇ/ㅏㅏ 같은 단독 자모가 안 써짐"(#100). Windows/Linux도 동일.
      if (isMacWebView && !compositionMachine && data.length === 1) {
        const cp = data.charCodeAt(0);
        if (cp >= 0x3130 && cp <= 0x318f) return;
      }
      writeToSession(data);
      broadcastInput(paneId ?? "", data); // 브로드캐스트 ON이면 다른 패널에도.
      // (#152) 명령 실행(Enter)마다 잠시 뒤 원격 cwd를 한 번 갱신해 재접속 복귀 캐시를 최신화.
      // 상시 폴링이 아니라 Enter 트리거 + 디바운스라 부하가 거의 없다.
      if (data.includes("\r")) scheduleCwdProbe();
      imeDiag.onDataChars += data.length; // [진단 #83]
      scheduleImeDiag();

      // 대체 화면 TUI(vim/Claude Code/less 등)에서는 줄 추적·인라인 제안을 끈다 — 키 입력이
      // 셸 명령줄이 아니라 그 앱으로 가므로 제안이 무의미하고, →/End로 수락되면 앱의 키 동작을
      // 가로챈다. 일반 화면일 때만 추적/제안한다.
      if (term.buffer.active.type === "alternate") {
        lineBufRef.current = "";
        if (suggestionRef.current) {
          suggestionRef.current = null;
          setSuggestion(null);
        }
        return;
      }
      // 비밀번호 프롬프트 입력 라인은 히스토리/제안에서 제외(#118) — 에코가 꺼져 화면엔 안
      // 보이지만 키 입력 추적엔 잡히므로 여기서 막는다. Enter로 비밀번호 모드를 해제한다.
      if (passwordModeRef.current) {
        if (data.includes("\r") || data.includes("\n")) passwordModeRef.current = false;
        lineBufRef.current = "";
        if (suggestionRef.current) {
          suggestionRef.current = null;
          setSuggestion(null);
        }
        return;
      }
      // 입력 라인 추적 (단순): 타이핑/백스페이스/엔터만 정확. 화살표 등은 라인 리셋.
      for (const ch of data) {
        if (ch === "\r" || ch === "\n") {
          const cmd = lineBufRef.current.trim();
          if (cmd) addHistory(cmd);
          lineBufRef.current = "";
        } else if (ch === "\x7f" || ch === "\b") {
          lineBufRef.current = lineBufRef.current.slice(0, -1);
        } else if (ch >= " " && ch !== "\x7f") {
          lineBufRef.current += ch;
        } else {
          // 기타 제어문자(화살표/Ctrl-C 등) → 추적 신뢰 불가, 리셋.
          lineBufRef.current = "";
        }
      }
      const buf = lineBufRef.current;
      const sug = buf ? suggest(buf) : null;
      suggestionRef.current = sug;
      setSuggestion(sug);
    });

    // 한글/CJK IME 처리.
    // WKWebView(macOS)는 이 textarea에 compositionstart/end 이벤트를 보내지 않고
    // 조합 키에 keyCode 229만 준다. 그래서 xterm의 조합 처리기가 음절 경계를 못 잡고
    // 깨진 자모/음절을 onData로 흘린다. 대신 조합 키를 xterm이 처리하지 못하게 막고,
    // textarea.value(항상 올바른 전체 텍스트)를 PTY에 직접 미러링한다.
    // imeSent: 현재 IME 입력 중 이미 PTY로 보낸 부분. 값이 바뀌면 공통 접두 이후를
    // 백스페이스(\x7f)로 지우고 새 꼬리를 보내 셸 라인이 textarea와 일치하도록 한다.
    const ta = term.textarea;
    const resetIme = () => {
      imeActive = false;
      imeSent = "";
      imeUnsynced = false; // textarea를 비우므로 미전송 잔류도 함께 소멸(#147).
      if (ta) ta.value = "";
    };
    ta?.addEventListener("blur", () => {
      mirrorFocusLost = true;
    });
    // (#159·#170) 포커스 왕복 뒤 첫 변경 직전: 미러 기준선을 지금 textarea 값으로 맞춘다(전송 없음).
    // keydown과 beforeinput 중 먼저 오는 쪽에서 한 번. 229-only 맥에서 한글 키는
    // beforeinput → input → keydown(229) 순서라(실기기 녹화), keydown에서만 맞추면 그보다 먼저
    // 도는 input의 미러 diff가 비어 있는 textarea와 옛 기준선을 비교해 이미 친 줄 전체를
    // \x7f로 지웠다(#170 — "한참 뒤 한글로 이어 쓰면 앞 글이 다 지워짐").
    const rebaselineAfterFocusLoss = () => {
      if (!mirrorFocusLost) return;
      mirrorFocusLost = false;
      if (imeActive && ta) imeSent = ta.value.replace(/\u00a0/g, " ");
    };
    ta?.addEventListener("beforeinput", rebaselineAfterFocusLoss, true);
    // 미러를 켠다(macOS 229 / iOS 한글 자모 keydown 공통).
    const engageMirror = () => {
      if (!imeActive) {
        // 미러 시작 시 textarea의 기존 내용(예: ⌘V 잔류 — xterm paste 핸들러는
        // preventDefault하지 않아 전송 후 기본 동작이 같은 텍스트를 textarea에
        // 남긴다)을 기준선으로 잡는다. 빈 기준선으로 시작하면 그 잔류가 통째로
        // 다시 전송돼 "붙여넣기가 또 되는" 중복이 생긴다(#97).
        // 단, 미러 OFF 중 IME가 넣은 미전송 내용(#147)은 기준선으로 삼지 않는다 —
        // 빈 기준선이면 다음 flush가 textarea 전체를 전송해 떨어뜨린 자모가 복구된다.
        imeSent = imeUnsynced ? "" : (ta?.value ?? "");
        imeUnsynced = false;
      }
      imeActive = true;
    };
    // iOS 키보드가 keydown.key로 주는 한글 호환 자모(ㄱ–ㆎ). 완성 음절은 keydown에 오지 않는다.
    const IOS_JAMO = /^[\u3131-\u318e]$/;
    // textarea.value(항상 올바른 전체 텍스트)와 이미 보낸 부분(imeSent)의 차이를 계산해,
    // 공통 접두 이후를 백스페이스로 지우고 새 꼬리를 PTY로 보낸다. 셸 라인을 textarea와
    // 일치시킨다. input 이벤트와 compositionend 양쪽에서 호출(둘 다 idempotent).
    const flushMirror = () => {
      if (!ta) return;
      // NBSP 정규화를 **비교 전에** 적용한다(#143). 종전(#100)엔 전송 직전에만 정규화하고
      // imeSent에는 원본(NBSP 포함)을 저장했는데, macOS가 삭제 도중 스페이스를 NBSP로
      // 되돌려 쓰면 U+0020≠U+00A0 불일치로 백스페이스 1타마다 "2글자 되감기+스페이스
      // 재전송"(\x7f\x7f␣)이 나갔다(실측 ring: " "↔NBSP 플립). 그 폭풍이 원격 셸
      // 재그리기와 얽혀 좁은/랩된 줄에서 "지워도 화면에 글자가 남는" 잔여를 만들었다.
      // 비교·저장·전송을 전부 정규화 값으로 통일하면 플립은 no-op, 백스페이스는 항상
      // 정확히 \x7f 1개가 된다.
      const full = ta.value.replace(/\u00a0/g, " ");
      let c = 0;
      while (c < full.length && c < imeSent.length && full[c] === imeSent[c]) {
        c++;
      }
      const bs = imeSent.length - c;
      // 순수 ASCII 값에서 2글자 이상을 되감는 재작성은 사용자가 친 키가 아니라 macOS
      // 예측 텍스트류가 textarea를 고쳐 쓴 것이다(#83 M5: `df -h` 5타에 백스페이스 10개
      // 폭풍 → zsh 재그리기와 얽혀 프롬프트 잔상; writingsuggestions=false로도 안 막힘).
      // 터미널은 raw 키 입력을 원하므로 그런 재작성은 PTY로 보내지 않고 추적값만 동기화
      // 한다(이후 append는 정상 전송). 한글/CJK가 섞인 값은 진짜 조합 되감기이므로 종전대로
      // 전부 미러링. (백스페이스 1개는 실제 Backspace 키/단일 교정이라 허용.)
      const asciiOnly =
        /^[\x20-\x7e]*$/.test(full) && /^[\x20-\x7e]*$/.test(imeSent);
      if (asciiOnly && bs > 1) {
        imeDiag.bsSuppressed += bs; // [진단 #83]
        imeSent = full;
        return;
      }
      imeDiag.mirrorBs += bs; // [진단 #83]
      imeDiag.mirrorChars += full.length - c; // [진단 #83]
      let out = "";
      for (let i = 0; i < bs; i++) out += "\x7f";
      out += full.slice(c); // full은 위에서 이미 NBSP 정규화됨(#100·#143).
      if (out) {
        writeToSession(out);
        broadcastInput(paneId ?? "", out);
      }
      imeSent = full;
    };
    // ⌘V 붙여넣기 잔류 정리 (#97): xterm paste 핸들러는 텍스트를 PTY로 보낸 뒤
    // preventDefault를 하지 않아, 기본 동작이 같은 텍스트를 textarea에 삽입해 남긴다.
    // 다음 틱에 비워 미러가 잔류를 재전송하지 못하게 한다(조합 중이면 건드리지 않음).
    if (ta) {
      ta.addEventListener("paste", () => {
        setTimeout(() => {
          if (!imeActive && ta.value) {
            ta.value = "";
            imeUnsynced = false; // 잔류가 사라졌으니 미전송 표시도 무효(#147).
          }
        }, 0);
      });
      // (#140) 조합-스페이스 지연 전송: xterm의 compositionend 리스너(먼저 등록)가 음절
      // 전송 setTimeout을 큐잉한 다음, 나중에 등록된 이 리스너가 공백 setTimeout을 큐잉한다
      // → 큐 순서상 항상 "음절 → 공백". 전 플랫폼(Windows/Linux 네이티브 IME 포함).
      ta.addEventListener("compositionend", () => {
        if (!pendingComposedSpace) return;
        pendingComposedSpace = false;
        window.setTimeout(() => {
          writeToSession(" ");
          broadcastInput(paneId ?? "", " ");
          lineBufRef.current += " "; // 제안/히스토리 라인 추적 유지
        }, 0);
      });
    }
    // 미러는 macOS에서만 켠다. Windows/Linux는 xterm 네이티브 IME가 한글/CJK를 직접 처리하므로
    // 미러 리스너를 등록하지 않는다(미러가 첫 음절 후 stuck되어 입력을 막던 #88을 근본 차단).
    if (ta && (isMacWebView || isIOSWebView)) {
      // 캡처 단계로 등록해 xterm의 input 핸들러보다 먼저 실행 → IME 중에는
      // stopImmediatePropagation으로 xterm이 같은 input을 또 보내는 이중 전송을 막는다.
      ta.addEventListener(
        "input",
        (ev) => {
          if (!imeActive) {
            // (#147) 미러 OFF 상태에서 textarea에 들어온 입력. 붙여넣기 잔류(#97)는 xterm
            // paste 핸들러가 이미 전송했으므로 종전대로 무시하지만, IME 조합 삽입(80ms
            // 유예창에 229가 네이티브로 통과된 첫 자모 등)은 아무도 전송하지 않은 값이다.
            // 한글/CJK가 보이면 미전송 표시를 남겨, 미러 시작 시 기준선이 아니라 전송
            // 대상으로 처리되게 한다.
            if (
              (ev as InputEvent).inputType !== "insertFromPaste" &&
              COMPOSED_ALIVE.test(ta.value)
            ) {
              imeUnsynced = true;
            }
            return; // 영어/제어키는 xterm 기존 경로가 담당.
          }
          ev.stopImmediatePropagation();
          flushMirror();
          scheduleImeDiag(); // [진단 #83]
        },
        true,
      );
      // 최신 WKWebView에서 표준 composition 이벤트가 발생하면 그 사실을 기억해 커스텀 미러를
      // 끈다(한 번이라도 관찰되면 이후 전부 xterm 네이티브 IME에 맡긴다 — 구형은 미러 유지).
      // 자가치유(#133) 비활성 신호(#136): "아무 composition"도 "한글 전용"도 아니라
      // **라틴 밖 문자를 조합하는 composition**이어야 한다. 아무 CS로 켜면 악센트·받아쓰기
      // 라틴 단발이 heal을 굶기고(치유 굶주림), 한글 전용으로 좁히면 일본어/중국어 조합
      // 세션에서 heal이 오발동해 CJK 입력을 깬다. COMPOSED_ALIVE(=U+024F 초과)면 진짜
      // 조합 IME가 살아있다는 뜻이라 latch가 유효 → heal 비활성.
      const markCompositionSeen = (data: string | null) => {
        if (!data || !COMPOSED_ALIVE.test(data)) return;
        csSeenSession = true;
        stale229 = 0;
      };
      ta.addEventListener("compositionstart", () => {
        imeDiag.nCS++; // [진단 #83]
        scheduleImeDiag();
        composing = true;
        nativeComposition = true;
        // 조합 머신에선 textarea를 건드리지 않는다 — 네이티브 composition이 소유하므로
        // ta.value를 비우면 조합 중인 음절이 깨진다("한글이 제대로 안 써짐"의 직접 원인).
        if (!compositionMachine) resetIme();
      });
      ta.addEventListener("compositionupdate", (e) => {
        imeDiag.nCU++;
        scheduleImeDiag();
        // 조합 중 한글이 보이면 이 머신은 네이티브 composition으로 한글을 처리한다 — 미러 영구 OFF.
        markCompositionMachine((e as CompositionEvent).data);
        markCompositionSeen((e as CompositionEvent).data);
      });
      ta.addEventListener("compositionend", (e) => {
        imeDiag.nCE++;
        scheduleImeDiag();
        composing = false;
        markCompositionMachine((e as CompositionEvent).data);
        markCompositionSeen((e as CompositionEvent).data);
        // 조합 머신으로 확정됐으면 영구히 네이티브 유지(미러로 절대 복귀하지 않음).
        if (compositionMachine) return;
        // (미확정/229-only) 조합이 끝나면 잠깐 뒤 미러 모드로 복귀한다(직후 따라오는 229
        // keydown까지는 네이티브로 통과). 영구 latch의 미러 박탈만 없앤다(v0.14.3).
        window.setTimeout(() => {
          nativeComposition = false;
        }, 80);
      });
    }

    // Ctrl-R(히스토리 검색) / Tab(인라인 제안 수락) 가로채기.
    term.attachCustomKeyEventHandler((e) => {
      if (e.type !== "keydown") return true;
      // (#159) 포커스 왕복 뒤 첫 키: 미러 기준선을 현재 textarea 값으로 재동기화(전송 없음).
      rebaselineAfterFocusLoss();
      // 모바일 온스크린 키바의 Ctrl 스티키 (#114): 켜져 있으면 다음 글자 1개를 Ctrl 조합으로
      // 보내고 끈다. 소프트 키보드로 친 영문자가 ⌃C/⌃D 등으로 전송된다.
      if (mobileCtrl.get() && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const seq = ctrlSeq(e.key);
        if (seq) {
          e.preventDefault();
          mobileCtrl.clear();
          sendToSessionRef.current?.(seq);
          return false;
        }
      }
      // 특수키(Backspace/Enter/Space/방향키 등)도 로컬 IME 카운터 누적을 깨운다.
      if (isMacWebView && (e.key.length !== 1 || e.key === " ")) scheduleImeDiag();
      // 세션이 죽었으면(절전 후 SSH 단절·셸 종료) Enter로 제자리 재접속 (#96).
      // 재접속 시 onSshConnected가 다시 발화하므로 호스트 tmux 자동 attach도 복원된다.
      if (sessionDead && e.key === "Enter") {
        sessionDead = false;
        // spawnFresh의 첫 동작이 잔존 모드 해제(대체 화면 탈출 포함)라, 메시지는 그 뒤에
        // 써야 normal 버퍼에 보인다 — TUI(대체 화면) 사용 중 끊긴 경우(#99).
        // (#152) 마지막 원격 위치를 알면 재접속 후 그리로 복귀(SSH 한정, 홈 대신).
        const restore = source.kind === "ssh" ? lastKnownCwd : null;
        void spawnFresh(restore);
        term.writeln(tRef.current.reconnecting);
        return false;
      }
      // (#190) 에이전트 창의 Shift+Enter = 줄바꿈. xterm.js에는 kitty 키보드 규약이 없어 Shift+Enter가
      // 그냥 Enter(\r)로 가고 Claude Code·Codex가 바로 전송한다. 세 에이전트 모두 Ctrl+J(\n)를
      // 줄바꿈으로 받으므로 에이전트가 있는 창에서만 바꿔 보낸다(평범한 셸에선 \n도 실행이라 그대로).
      if (
        e.key === "Enter" &&
        e.shiftKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !e.isComposing &&
        e.keyCode !== 229 &&
        agentNow
      ) {
        e.preventDefault();
        writeToSession("\n");
        return false;
      }
      // ⌘F: 터미널 스크롤백 검색 오버레이 열기.
      if (e.metaKey && !e.ctrlKey && !e.altKey && (e.key === "f" || e.key === "F")) {
        e.preventDefault();
        setSearchOpen(true);
        return false;
      }
      // ⌘↑ / ⌘↓: 이전/다음 명령(OSC 133 마크)으로 점프.
      if (
        e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.shiftKey &&
        (e.key === "ArrowUp" || e.key === "ArrowDown")
      ) {
        const lines = cmdMarkers
          .filter((m) => m && !m.isDisposed && m.line >= 0)
          .map((m) => m.line)
          .sort((a, b) => a - b);
        if (lines.length) {
          e.preventDefault();
          const top = term.buffer.active.viewportY;
          const target =
            e.key === "ArrowUp"
              ? [...lines].reverse().find((l) => l < top)
              : lines.find((l) => l > top + 1);
          if (target !== undefined) term.scrollToLine(Math.max(0, target - 1));
          return false;
        }
      }
      // ⌘C 복사: xterm 선택은 DOM 선택이 아니라 자체 모델이라 OS 기본 복사가 빈 내용을
      // 복사한다. 선택이 있으면 직접 가로채 term.getSelection()을 클립보드에 쓴다.
      // (선택이 없으면 통과 — Ctrl-C는 SIGINT라 metaKey 조건으로만 가로챈다.)
      if (e.metaKey && !e.ctrlKey && !e.altKey && (e.key === "c" || e.key === "C")) {
        if (term.hasSelection()) {
          e.preventDefault();
          const sel = term.getSelection();
          if (sel) void copyText(sel);
          return false;
        }
        return true;
      }
      // 단어 단위 삭제 — Option+Delete(⌥⌫) / Alt+Backspace. readline의 backward-kill-word를
      // 부르는 ESC+DEL(`\e\x7f`)을 보낸다(zsh/bash 기본 바인딩). 전 플랫폼 공통(Alt). (#112)
      if (e.altKey && !e.metaKey && !e.ctrlKey && e.key === "Backspace") {
        e.preventDefault();
        writeToSession("\x1b\x7f");
        return false;
      }
      // 줄 전체 삭제 — Cmd+Delete(⌘⌫). 줄 시작까지 지우는 Ctrl-U(`\x15`)를 보낸다
      // (zsh kill-whole-line / bash unix-line-discard). (#112)
      if (e.metaKey && !e.ctrlKey && !e.altKey && e.key === "Backspace") {
        e.preventDefault();
        writeToSession("\x15");
        return false;
      }
      // Windows/Linux 복사/붙여넣기 단축키 (#101). macOS는 위 ⌘ 경로를 쓰므로 제외.
      // Ctrl+C: 선택이 있으면 복사, 없으면 SIGINT로 통과(Windows Terminal/VS Code 방식).
      // Ctrl+Shift+C: 항상 복사(SIGINT 충돌 없음). Ctrl+V / Ctrl+Shift+V: 붙여넣기.
      if (!isMacWebView && e.ctrlKey && !e.altKey && (e.key === "c" || e.key === "C")) {
        if (term.hasSelection()) {
          e.preventDefault();
          const sel = term.getSelection();
          if (sel) void copyText(sel);
          return false; // 복사
        }
        // 선택 없음: Ctrl+Shift+C는 무동작(소비), Ctrl+C는 SIGINT로 통과.
        return !e.shiftKey;
      }
      if (!isMacWebView && e.ctrlKey && !e.altKey && (e.key === "v" || e.key === "V")) {
        e.preventDefault();
        void readClipboard().then((t) => {
          if (t) term.paste(t); // bracketed-paste 모드를 존중해 PTY로 전달.
          else if (source.kind === "ssh") void readClipboardImage().then((b) => b && pasteImage(b)); // (#192)
        });
        return false;
      }
      // 조합을 커밋하는 스페이스(#140): 그대로 두면 xterm이 음절을 두 번 보낸다 —
      // CompositionHelper.keydown이 keyCode 32(≠229/모디파이어)에서 finalize(false)로 음절을
      // 즉시 전송하고, keydown 계속 진행이 스페이스를 전송한 뒤, compositionend의 setTimeout이
      // textarea를 다시 읽어 음절을 재전송한다(Enter는 CR에서 textarea를 비워 안 겹치지만
      // 스페이스는 비우기가 없다). mac 조합머신에선 #100 가드(조합 중 onData 폐기)가 즉시
      // 전송분(음절+공백)을 삼켜 띄어쓰기가 사라진다(T7 실측: "st7-가x"). keydown을 여기서
      // 삼키고, compositionend 후 xterm의 지연 음절 전송 다음 큐 순서로 공백을 보낸다
      // (아래 compositionend 리스너). 조합이 계속되는 IME(일본어 변환 스페이스 등)는
      // compositionend가 안 와 플래그가 남는데, 다음 keydown에서 폐기한다.
      if (pendingComposedSpace && e.key !== " ") pendingComposedSpace = false;
      if (
        e.key === " " &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        (e.isComposing || composing) &&
        !imeActive
      ) {
        e.preventDefault();
        pendingComposedSpace = true;
        return false;
      }
      // IME 조합 키(keyCode 229). 미러는 구형 macOS WKWebView 전용이다. macOS가 아니거나
      // (Windows/Linux) 최신 WKWebView(nativeComposition)면 xterm 네이티브 IME가 처리하도록
      // 그대로 통과시킨다. 구형 macOS WKWebView(composition 이벤트 없음)만 미러로 처리한다.
      if (e.keyCode === 229) {
        imeDiag.n229++; // [진단 #83]
        scheduleImeDiag();
        // latch 자가 복구(#133): 조합 머신으로 latch됐지만 이 세션에서 composition이 전혀
        // 시작되지 않은 채 인쇄형 229 키만 쌓이면 — 입력기/OS 변경으로 229-only로 회귀한
        // 것 — latch를 지우고 이번 키부터 미러로 처리한다. (Backspace/229는 정상 조합
        // 머신에서 한글 삭제 시에도 발생하므로 카운트에서 제외.)
        if (
          isMacWebView &&
          compositionMachine &&
          !csSeenSession &&
          e.key !== "Backspace"
        ) {
          stale229 += 1;
          if (stale229 >= 4) healStaleCompositionLatch();
        }
        // 조합 머신(네이티브 IME가 한글 처리)·진행 중 composition·비-macOS는 네이티브로 넘긴다.
        // 미러는 composition 이벤트가 전혀 없는 229-only macOS에서만 켠다.
        if (!isMacWebView || nativeComposition || compositionMachine) return true;
        engageMirror();
        return false;
      }
      // iOS: 한글 자모 keydown이 미러를 켠다(#162). 이 keydown은 자모를 넣는 input보다 먼저
      // 오므로 기준선은 그 자모가 들어가기 전 값이다.
      if (
        isIOSWebView &&
        !imeActive &&
        e.key.length === 1 &&
        IOS_JAMO.test(e.key) &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey
      ) {
        engageMirror();
        return false;
      }
      // 한글 미러 세션이 시작된 뒤에는 그 줄 전체(공백·영어 포함)를 textarea 미러로
      // 처리한다. xterm과 textarea를 번갈아 만지면 추적이 어긋나 자모가 새기 때문.
      if (imeActive) {
        // 수정자 단독 키(Shift 등)는 조합 중 함께 눌린다(쌍자음 ㅆ=Shift+ㅅ, 대문자 등).
        // reset하면 조합과 미러 상태가 깨지므로 그대로 통과시키고 미러 세션을 유지한다.
        if (
          e.key === "Shift" ||
          e.key === "Control" ||
          e.key === "Alt" ||
          e.key === "Meta" ||
          e.key === "CapsLock"
        ) {
          return true;
        }
        const printable =
          e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey;
        // 일반 문자/스페이스/백스페이스는 textarea가 받아 미러가 보낸다(xterm 차단).
        if (printable || e.key === "Backspace") {
          // (#143) 미러가 아는 텍스트가 바닥난 상태의 백스페이스: 붙여넣기(#97 정리로
          // textarea에 없음) 등 미러 밖에서 셸 라인에 들어간 텍스트가 남아 있어도,
          // 빈 textarea에는 기본 삭제가 일으킬 input 이벤트가 없어 백스페이스가 통째로
          // 증발했다("한글은 지워지는데 붙여넣기한 부분부터 안 지워짐" — 실측 재현).
          // 이 경우 \x7f를 PTY로 직접 보낸다(미러 상태는 빈 그대로라 오염 없음).
          if (e.key === "Backspace" && ta && ta.value === "") {
            e.preventDefault();
            writeToSession("\x7f");
            broadcastInput(paneId ?? "", "\x7f");
            return false;
          }
          return false;
        }
        // Enter/화살표/Ctrl/Cmd/Esc/Tab 등 → 미러 종료 후 xterm 정상 처리로 넘긴다.
        // (Enter는 xterm이 \r 한 번만 보내고 textarea 줄바꿈도 preventDefault로 막는다.)
        resetIme();
      }
      if (e.ctrlKey && (e.key === "r" || e.key === "R")) {
        setHistorySearch(true);
        return false; // PTY로 보내지 않음 — 앱이 처리
      }
      // 인라인 제안 수락 = Shift+→ (#139). 이 키는 두 번 뒤집힌 이력이 있다:
      //   #102 Tab → →/End  (Tab이 셸 완성과 충돌: 제안이 뜨면 셸 완성을 못 함)
      //   #127 →/End → Tab  (→/End가 순수 커서 이동과 충돌, tmux/TUI에서 무동작)
      // 즉 #127이 #102가 Tab을 버린 이유를 되돌려 셸 완성 충돌이 되살아났다. Shift+→는
      // 셸에 기본 바인딩이 없어(터미널은 \e[1;2C 전송) 양쪽 충돌이 모두 없다 — Tab은 항상
      // 셸 완성, →/End 단독은 순수 커서 이동으로 각각 제자리를 찾는다.
      // 프롬프트(일반 화면)에서 **모디파이어 + 방향키는 전부 삼킨다**(#139). 셸에는 이
      // 시퀀스(\e[1;2C 류) 바인딩이 없어 그대로 흘리면 앞부분(\e[1)만 먹히고 나머지가
      // ";2C" 처럼 화면에 그대로 찍힌다(실측). 삼키는 쪽이 쓰레기 문자보다 낫다.
      // 유일한 동작은 Shift+→ — 인라인 제안이 떠 있으면 수락한다(없으면 무동작).
      // 대체 화면 TUI(vim/less/tmux 등)는 이 시퀀스를 제대로 처리하므로 그쪽은 통과.
      // ⌘↑/⌘↓(명령 점프)는 이 블록보다 앞에서 처리되므로 영향받지 않는다.
      const isArrowKey =
        e.key === "ArrowLeft" ||
        e.key === "ArrowRight" ||
        e.key === "ArrowUp" ||
        e.key === "ArrowDown";
      if (
        isArrowKey &&
        (e.shiftKey || e.altKey || e.metaKey || e.ctrlKey) &&
        term.buffer.active.type !== "alternate"
      ) {
        e.preventDefault();
        // 제안 수락은 다른 모디파이어가 섞이지 않은 순수 Shift+→ 일 때만.
        if (e.key === "ArrowRight" && e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey) {
          const sug = suggestionRef.current;
          const rest = sug ? sug.slice(lineBufRef.current.length) : "";
          if (sug && rest) {
            writeToSession(rest);
            lineBufRef.current = sug;
            suggestionRef.current = null;
            setSuggestion(null);
          }
        }
        return false;
      }
      // Tab은 언제나 셸 완성(파일/디렉터리/명령)으로 통과한다 — 제안 수락은 위 Shift+→ 담당.
      // 브라우저 기본 포커스 이동만 막는다(포커스가 AI 패널 등으로 넘어가는 것 방지).
      if (e.key === "Tab" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        writeToSession(e.shiftKey ? "\x1b[Z" : "\t"); // Shift+Tab은 역탭 \e[Z.
        return false;
      }
      return true;
    });

    // 대체 화면(less/man/vim 등)은 출력이 xterm 스크롤백에 안 쌓여 휠이 동작하지 않는다.
    // 대체 화면 + 앱이 마우스 리포팅을 안 켠 경우, 휠을 위/아래 화살표로 변환해 PTY로 보낸다.
    // (마우스 모드를 켠 앱(tmux mouse on 등)은 그대로 두어 마우스 이벤트가 전달되게 한다.)
    term.attachCustomWheelEventHandler((e) => {
      if (!altWheelRef.current) return true;
      if (term.buffer.active.type !== "alternate") return true;
      if (term.modes.mouseTrackingMode !== "none") return true;
      const root = containerRef.current;
      const cell = root && term.rows ? root.clientHeight / term.rows : 0;
      let lines = cell > 0 ? Math.round(Math.abs(e.deltaY) / cell) : 0;
      if (lines < 1) lines = 1;
      lines = Math.min(lines, term.rows);
      const appCursor = term.modes.applicationCursorKeysMode;
      const key = e.deltaY < 0 ? (appCursor ? "\x1bOA" : "\x1b[A") : appCursor ? "\x1bOB" : "\x1b[B";
      writeToSession(key.repeat(lines));
      return false; // 기본(빈 스크롤백) 동작 취소
    });

    const onResizeDisposable = term.onResize(({ cols, rows }) => {
      if (!sessionId) return;
      void queueResize(sessionId, cols, rows); // (#196) 순서대로
    });

    // 셸/tmux가 설정한 터미널 제목(OSC 0/2)을 App에 알려 탭 라벨에 반영한다 (#89).
    const onTitleDisposable = term.onTitleChange((title) => {
      emitTitleChange({ paneId: paneId ?? "", title });
    });

    // 숨김(배경) 탭은 컨테이너가 0 크기가 된다. 이때 fit()하면 cols/rows가 최소값으로
    // 줄고, 그 작은 크기가 PTY/원격으로 전달된다. 여러 탭이 같은 tmux 세션에 attach돼
    // 있으면 tmux가 가장 작은 클라이언트에 맞춰 폭을 1~2칸으로 줄여 화면이 깨진다.
    // 실제 크기가 있을 때만 fit한다.
    // 창을 아주 작게 줄이면 fit이 폭을 ~2칸까지 줄여, 그 폭에서 셸이 프롬프트를 세로로 쪼개
    // 그린 줄들이 스크롤백에 남는다(창을 키워도 잔상으로 남음). cols/rows에 최소값을 둬서
    // 터미널이 그 밑으로는 안 줄어들게 한다(컨테이너가 더 좁으면 내용이 잘릴 뿐, 깨지지 않음).
    const MIN_COLS = 20;
    const MIN_ROWS = 4;
    const safeFit = () => {
      const el = containerRef.current;
      if (!el || el.clientWidth < 8 || el.clientHeight < 8) return;
      try {
        const dims = fit.proposeDimensions();
        if (!dims || !isFinite(dims.cols) || !isFinite(dims.rows)) return;
        const cols = Math.max(MIN_COLS, dims.cols);
        const rows = Math.max(MIN_ROWS, dims.rows);
        if (cols !== term.cols || rows !== term.rows) term.resize(cols, rows);
      } catch {}
    };
    // RO 콜백 안에서 fit()이 동기로 크기를 바꾸면 "ResizeObserver loop" 경고가 나고,
    // 일부 환경에선 이후 알림이 끊겨 재fit이 멈춘다(창을 키워도 안 늘어남). RAF로 미뤄 방지.
    // (#196) 탭이 다시 보이거나(App이 fit을 부름) 창이 다시 앞에 오면 지금 크기를 한 번 보낸다. 그 사이
    // 크기 바꿈이 사라졌거나 어긋났어도 바로잡힌다. 같은 크기면 프로그램에 신호가 가지 않는다(커널이 무시).
    const syncSize = () => {
      const el = containerRef.current;
      if (!sessionId || !el || el.clientWidth < 8 || el.clientHeight < 8) return;
      void queueResize(sessionId, term.cols, term.rows);
    };
    let roRaf = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(roRaf);
      roRaf = requestAnimationFrame(safeFit);
    });
    ro.observe(containerRef.current);
    // ResizeObserver만으로는 일부 상황(스플래시/온보딩 직후 작은 창에서 시작, 창 확대)에서
    // 재fit이 누락돼 터미널이 작은 행/열에 멈춘다. 윈도우 resize 이벤트로도 직접 refit하고,
    // 마운트 직후 레이아웃이 정착된 뒤 몇 번 더 fit해 초기 크기를 바로잡는다.
    const onWinResize = () => safeFit();
    window.addEventListener("resize", onWinResize);
    window.addEventListener("focus", syncSize); // (#196)
    const raf = requestAnimationFrame(safeFit);
    const fitT1 = setTimeout(safeFit, 80);
    const fitT2 = setTimeout(safeFit, 300);

    // Edit 메뉴 / 우클릭 Copy 등 keydown 없이 발생하는 복사도 가로채 xterm 선택을 넣는다.
    // (컨테이너 스코프라 다른 입력 필드 복사엔 영향 없음.)
    const copyTarget = containerRef.current;
    const onCopy = (ev: ClipboardEvent) => {
      if (!term.hasSelection()) return;
      const sel = term.getSelection();
      if (!sel) return;
      ev.clipboardData?.setData("text/plain", sel);
      ev.preventDefault();
    };
    copyTarget.addEventListener("copy", onCopy);

    // (#192) SSH 탭에 이미지를 붙여넣으면(글 없이 이미지만) 세션과 같은 연결로 원격 임시 폴더에
    // 올리고 그 경로를 붙여넣는다 — 서버의 Claude Code 등에 화면 캡처를 줄 때.
    let pasteBusy = false;
    const pasteImage = async (blob: Blob) => {
      if (source.kind !== "ssh" || !sessionId || pasteBusy) return;
      const t = tRef.current;
      if (blob.size > 10 * 1024 * 1024) {
        showToast({ kind: "error", text: t.pasteTooLarge });
        return;
      }
      pasteBusy = true;
      const toastId = showToast({ kind: "info", text: t.pasteUploading }, 60_000);
      try {
        const bytes = new Uint8Array(await blob.arrayBuffer());
        const ext = PASTE_EXT[blob.type] ?? "png";
        const d = new Date();
        const p2 = (n: number) => String(n).padStart(2, "0");
        const stamp = `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}`;
        const name = `paste-${stamp}-${Math.random().toString(36).slice(2, 6)}.${ext}`;
        const path = await invoke<string>("ssh_paste_upload", {
          sessionId,
          hostId: source.hostId,
          name,
          dataB64: bytesToBase64(bytes),
        });
        term.paste(`${path} `);
        dismissToast(toastId);
        showToast({ kind: "ok", text: t.pasteUploaded(path) }, 4000);
      } catch (e) {
        dismissToast(toastId);
        showToast({ kind: "error", text: t.pasteFailed(String(e)) });
      } finally {
        pasteBusy = false;
      }
    };
    pasteImageRef.current = pasteImage;
    // ⌘V는 paste 이벤트로 온다 — xterm(textarea)보다 먼저 받도록 캡처 단계에서.
    const onPasteImage = (ev: ClipboardEvent) => {
      if (source.kind !== "ssh") return;
      const dt = ev.clipboardData;
      if (!dt || dt.getData("text/plain")) return; // 글이 있으면 글 붙여넣기
      const item = Array.from(dt.items ?? []).find((it) => it.kind === "file" && it.type.startsWith("image/"));
      const file = item?.getAsFile();
      if (!file) return;
      ev.preventDefault();
      ev.stopPropagation();
      void pasteImage(file);
    };
    copyTarget.addEventListener("paste", onPasteImage, true);

    // AIPanel이 이 패널의 출력을 컨텍스트로 가져가거나 명령을 주입할 수 있도록 등록.
    if (paneId) {
      registerTerminal(paneId, {
        getRecentText: (maxLines = 50) => {
          const buf = term.buffer.active;
          const lines: string[] = [];
          const start = Math.max(0, buf.length - maxLines);
          for (let i = start; i < buf.length; i++) {
            const line = buf.getLine(i);
            if (line) lines.push(line.translateToString(true));
          }
          return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
        },
        getScreen: () => {
          const b = term.buffer.active;
          const lines: string[] = [];
          for (let i = b.baseY; i < b.baseY + term.rows; i++) lines.push(b.getLine(i)?.translateToString(true) ?? "");
          return lines;
        },
        sendInput: (text) => {
          if (!sessionId) return;
          void invoke(cmds.writeCmd, {
            sessionId,
            dataB64: bytesToBase64(encoder.encode(text)),
          }).catch(() => {}); // 끝난 세션 (#195)
        },
        paste: (text) => term.paste(text),
        bracketedPaste: () => term.modes.bracketedPasteMode,
        fit: () => {
          safeFit();
          syncSize(); // (#196)
        },
        focus: () => term.focus(),
        serialize: () => {
          try {
            return serializeAddon.serialize();
          } catch {
            return "";
          }
        },
        getCwd: () => currentCwd,
      });
    }

    // 세션이 죽었을 때(절전 후 SSH 단절, 셸 종료 등) Enter로 제자리 재접속 (#96).
    let sessionDead = false;
    let unlistenClosed: UnlistenFn | null = null;

    const spawnFresh = async (restoreCwd?: string | null) => {
      // 죽은 세션의 프로그램(tmux/TUI)이 켜둔 DEC 프라이빗 모드는 xterm 인스턴스에 그대로
      // 남는다 — 마우스 트래킹이 잔존하면 새 셸에서 클릭이 "0;90;14M" 같은 시퀀스로
      // 타이핑된다(#99). 버퍼는 지우지 않고 모드만 로컬 해제: 마우스(1000/1002/1003/
      // 1005/1006/1015), 브래킷 페이스트(2004), 앱 커서(1), 대체 화면(1049), 커서 표시.
      term.write(
        "\x1b[?1003l\x1b[?1002l\x1b[?1000l\x1b[?1006l\x1b[?1005l\x1b[?1015l\x1b[?2004l\x1b[?1l\x1b[?1049l\x1b[?25h",
      );
      // 재접속 시 이전 화면 잔상 위에 새 세션이 겹쳐 찍히는 문제(#126): 버퍼를 비워 깨끗한
      // 화면에서 시작한다. tmux는 attach가 전체를 다시 그리므로 영향 없다.
      term.clear();
      if (traceNotice) term.write(tRef.current.traceRecording);
      try {
        sessionId = await invoke<string>(
          cmds.spawnCmd,
          cmds.spawnArgs(term.cols, term.rows),
        );
        let tmuxAttaching = false;
        if (source.kind === "ssh") {
          tmuxAttaching = onSshConnected?.() === true;
        }
        // spawn이 진행되는 동안 발생한 리사이즈(레이아웃 정착 refit 등)는 onResize에서
        // sessionId가 아직 없어 버려진다. 그 사이 xterm 크기가 바뀌었으면 PTY는 스폰 시점
        // 크기로 남아 셸이 옛 폭에서 줄을 꺾는다(특히 Windows ConPTY+cmd 입력 에코 — #88
        // 한글 입력 중 조기 줄바꿈). 스폰 직후 현재 크기를 한 번 동기화한다.
        // onSession보다 먼저 — App이 onSession에서 tmux attach를 보내므로(#90 복원),
        // attach가 최종 크기에서 일어나야 TUI가 옛 폭으로 그려지지 않는다.
        void queueResize(sessionId, term.cols, term.rows); // (#196) 순서대로
        // (#205) 복원 탭이 옛 세션에 다시 붙지 못했고, 그 까닭이 로그아웃 전에 뜬 데몬을 정리한
        // 것이면 한 줄 알린다. tmux로 다시 들어가면 tmux 화면이 이 줄을 덮는다.
        if (restoreSessionId && sessionId !== restoreSessionId && (await daemonReplacedStale())) {
          term.write(tRef.current.staleLogin);
        }
        onSession?.(sessionId);
        // (#153) 데몬이 힌트로 준 세션을 그대로 돌려줬다 = 새로 스폰한 게 아니라 **살아있던
        // 세션에 재attach**된 것. 화면은 비워둔 상태이므로 데몬이 보관한 스크롤백을 재생한다.
        if (restoreSessionId && sessionId === restoreSessionId) {
          try {
            const b64 = await invoke<string>("session_history", { sessionId });
            const sid = sessionId;
            if (b64) replay(base64ToBytes(b64), () => nudgeRedraw(sid));
          } catch {
            /* 히스토리 실패는 치명적이지 않다 — 빈 화면에서 계속 */
          }
        }
        // (#152) 재접속 복귀: 새 SSH 셸이 stdin을 읽기 시작하면 cd가 소비된다(PTY가 입력을
        // 버퍼링하므로 프롬프트 전 주입도 안전). 살짝 지연 후 마지막 원격 위치로 이동한다.
        // (#173) 셸이 아닌 프로그램이 받으면 안 된다 — tmux로 다시 들어가면 이 줄이 tmux 창 안의
        // 프로그램(예: Claude Code 입력창)에 입력되어 전송됐다. tmux 창은 자기 폴더를 그대로
        // 가지므로 보내지 않는다. 그 사이 전체 화면 프로그램(원격 rc가 띄운 tmux 등)이 떠도 그렇다.
        if (source.kind === "ssh" && restoreCwd && !tmuxAttaching) {
          const target = restoreCwd;
          setTimeout(() => {
            if (term.buffer.active.type === "alternate") return;
            writeToSession(`cd ${shQuote(target)}\r`);
          }, 500);
        }
      } catch (err) {
        if (source.kind === "ssh" && isSshConnectError(err)) {
          if (err.kind === "host_key_mismatch") {
            term.writeln(tRef.current.hostKeyMismatch(err.host, err.port));
            onSshError?.(err);
            return;
          }
          if (err.kind === "first_contact") {
            term.writeln(tRef.current.firstContact(err.host, err.port));
            onSshError?.(err);
            return;
          }
          if (err.kind === "password_required") {
            term.writeln(
              tRef.current.passwordRequired(err.user, err.host, err.port),
            );
            onSshError?.(err);
            return;
          }
          term.writeln(tRef.current.sshError(err.message));
          onSshError?.(err);
          return;
        }
        term.writeln(tRef.current.failedToStart(String(err)));
      }
    };

    (async () => {
      try {
        // attach 모드: listen 필터가 동작하도록 sessionId를 먼저 설정.
        if (attachSessionId) sessionId = attachSessionId;

        // 세션 스트림 종료(절전 중 SSH 단절·셸 exit 등) 알림 (#96). 죽은 세션으로의
        // 입력을 멈추고(아래에서 sessionId를 비움) 재접속 안내를 표시한다.
        unlistenClosed = await listen<{ session_id: string }>(
          "session:closed",
          (event) => {
            if (!sessionId || event.payload.session_id !== sessionId) return;
            sessionDead = true;
            sessionId = null;
            term.writeln(tRef.current.sessionClosed);
          },
        );

        unlistenOutput = await listen<OutputPayload>(cmds.outputEvent, (event) => {
          const payload = event.payload;
          // outputEvent(pty:output/ssh:output)는 모든 세션이 공유하는 전역 이벤트다.
          // sessionId가 아직 설정 전(spawn 진행 중)이면 아무것도 쓰지 않는다 — 안 그러면
          // 그 사이 다른 세션(예: 다른 탭에서 실행 중인 셸)의 출력이 이 터미널에 새어 들어와
          // 상단에 엉뚱한 프롬프트/내용이 찍힌다. 설정 후엔 자기 세션 것만 쓴다.
          if (!sessionId || payload.session_id !== sessionId) return;
          const bytes = base64ToBytes(payload.data_b64);
          term.write(bytes, scheduleAiScan);
          loggerRef.current?.append(bytes);
          // 비밀번호 프롬프트 감지(#118): 출력 꼬리를 유지하며 마지막 줄이 비밀번호 프롬프트면
          // 다음 입력 라인을 비밀번호로 보고 히스토리/제안에서 제외한다.
          try {
            const txt = stripAnsi(new TextDecoder().decode(bytes));
            outTailRef.current = (outTailRef.current + txt).slice(-256);
            const lastLine = outTailRef.current.split(/[\r\n]/).pop() ?? "";
            if (PWD_PROMPT_RE.test(lastLine)) passwordModeRef.current = true;
          } catch {
            /* 디코딩 실패 무시 */
          }
        });

        if (disposed) return;

        if (attachSessionId) {
          // 기존 세션 인계 — spawn하지 않는다. 이 창도 세션을 "소유"하므로 sessionId를 보고해
          // sessionByLeaf를 채운다(이 창에서 또 분리/병합할 때 세션을 찾을 수 있게).
          onSession?.(attachSessionId);
          // 백엔드 출력 ring buffer(이전 스크롤백 포함)를 받아 재생해 이전 출력 전체를 복원한다.
          // 실패/빈 값이면 화면 스냅샷으로 폴백.
          let replayed = false;
          try {
            const b64 = await invoke<string>("session_history", {
              sessionId: attachSessionId,
            });
            if (b64) {
              replay(base64ToBytes(b64));
              replayed = true;
            }
          } catch {}
          if (!replayed) {
            if (attachScreen) replay(attachScreen);
            else term.writeln(tRef.current.sessionHandover);
          }
          const finishAttach = () => {
            if (disposed) return;
            const el = containerRef.current;
            if (!el || el.clientWidth < 8 || el.clientHeight < 8) return;
            safeFit();
            void queueResize(attachSessionId, term.cols, term.rows); // (#196) 순서대로
            // 재생/스냅샷이 모두 없을 때만 Ctrl-L로 셸이 프롬프트를 다시 그리게 한다.
            if (!replayed && !attachScreen) writeToSession("\x0c");
            // 옛 출력을 재생했으면 프로그램이 화면을 다시 그리게 한다 (#193).
            if (replayed) nudgeRedraw(attachSessionId);
          };
          setTimeout(finishAttach, 250);
        } else {
          // 스폰/에러 처리는 spawnFresh로 일원화 — 끊김 후 Enter 재접속(#96)도 같은
          // 경로를 다시 호출한다. (OSC 7 cwd 훅의 런타임 주입은 제거됨 — 수신만 유지.)
          await spawnFresh();
        }
      } catch (err) {
        term.writeln(tRef.current.failedToStart(String(err)));
      }
    })();

    return () => {
      disposed = true;
      if (paneId) unregisterTerminal(paneId);
      copyTarget.removeEventListener("copy", onCopy);
      copyTarget.removeEventListener("paste", onPasteImage, true); // (#192)
      pasteImageRef.current = null;
      onBufChange.dispose();
      onBellDisposable.dispose(); // (#189)
      window.removeEventListener("resize", onWinResize);
      window.removeEventListener("focus", syncSize); // (#196)
      cancelAnimationFrame(raf);
      cancelAnimationFrame(roRaf);
      clearTimeout(fitT1);
      clearTimeout(fitT2);
      clearTimeout(imeDiagTimer); // [진단 #83]
      if (cwdProbeTimer) clearTimeout(cwdProbeTimer); // (#152)
      clearTimeout(aiScanTimer); // (#180)
      clearTimeout(aiSettleTimer);
      // 패널이 사라지면 에이전트도 목록에서 내린다(#187).
      if (agentNow) emitAgentStatus({ paneId: paneId ?? "", agent: null, state: null });
      ro.disconnect();
      onDataDisposable.dispose();
      onResizeDisposable.dispose();
      onTitleDisposable.dispose();
      if (unlistenOutput) unlistenOutput();
      if (unlistenClosed) unlistenClosed();
      // kill은 항상 보내되, 인계된 세션은 백엔드 detach_guard가 첫 kill을 무시한다.
      // 단 앱 자체가 종료/업데이트 재시작 중이면 **보내지 않는다**(#153): 세션은 데몬에
      // 남아 있어야 새로 뜬 UI가 다시 attach할 수 있다. pane/탭을 사용자가 닫은 경우는
      // 종전처럼 kill이 나간다(의도된 종료).
      if (sessionId && !isAppTeardown()) {
        void invoke(cmds.killCmd, { sessionId }).catch(() => {});
      }
      releaseTraceRecording(term.textarea); // #162 — 같은 pane에서 다시 만들어지면 이어받게
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
      sendToSessionRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceKey, retryNonce]);

  // 설정 변경 시 런타임 반영 (세션 재시작 없이).
  useEffect(() => {
    const term = termRef.current;
    if (!term) return;
    term.options.fontSize = termSettings.fontSize;
    term.options.fontFamily = termSettings.fontFamily;
    term.options.cursorBlink = termSettings.cursorBlink;
    term.options.scrollback = termSettings.scrollback;
    term.options.theme = TERMINAL_THEMES[termSettings.theme];
    term.options.macOptionIsMeta = termSettings.optionAsMeta; // (#190)
    // 숨김 탭(0 크기)에서 fit하면 작은 크기가 원격에 전달돼 tmux가 쪼그라든다. 보일 때만.
    const el = containerRef.current;
    if (el && el.clientWidth >= 8 && el.clientHeight >= 8) {
      try {
        fitRef.current?.fit();
      } catch {}
    }
  }, [termSettings]);

  const ctxAction = (fn: () => void) => {
    fn();
    setCtxMenu(null);
    termRef.current?.focus();
  };
  const doCopy = () =>
    ctxAction(() => {
      const sel = termRef.current?.getSelection();
      if (sel) void copyText(sel);
    });
  const doPaste = () =>
    ctxAction(() => {
      // term.paste로 보내야 bracketed-paste 모드와 개행(\n→\r) 정규화가 적용된다 (#156).
      // PTY에 원문을 직접 쓰면 셸이 bracketed paste를 켜 놨어도 여러 줄이 한 줄씩 즉시 실행된다.
      void readClipboard().then((txt) => {
        if (txt) termRef.current?.paste(txt);
        else if (source.kind === "ssh") void readClipboardImage().then((b) => b && pasteImageRef.current?.(b)); // (#192)
      });
    });
  const doSelectAll = () => ctxAction(() => termRef.current?.selectAll());
  const doClear = () => ctxAction(() => termRef.current?.clear());

  return (
    <div
      // overflow:hidden — 컨테이너가 최소 cols(20)보다 좁아지면 터미널이 더 넓게 렌더되는데,
      // 이를 클리핑하지 않으면 옆 AI 패널/프롬프트와 글자가 겹친다.
      style={{ position: "relative", width: "100%", height: "100%", overflow: "hidden" }}
      onContextMenu={(e) => {
        e.preventDefault();
        setCtxMenu({ x: e.clientX, y: e.clientY });
      }}
    >
      <div
        ref={containerRef}
        style={{
          width: "100%",
          height: "100%",
          overflow: "hidden",
          background: TERMINAL_THEMES[termSettings.theme].background,
        }}
      />
      {searchOpen && (
        <TerminalSearchOverlay
          labels={ctx}
          onFind={(q, dir) => {
            const opts = {
              decorations: {
                matchBackground: "#5a4a00",
                activeMatchBackground: "#b58900",
                matchOverviewRuler: "#b58900",
                activeMatchColorOverviewRuler: "#ffd75f",
              },
            };
            if (!q) {
              searchRef.current?.clearDecorations();
              return;
            }
            if (dir === "prev") searchRef.current?.findPrevious(q, opts);
            else searchRef.current?.findNext(q, opts);
          }}
          onClose={() => {
            searchRef.current?.clearDecorations();
            setSearchOpen(false);
            termRef.current?.focus();
          }}
        />
      )}
      {ctxMenu && (
        <TerminalContextMenu
          x={ctxMenu.x}
          y={ctxMenu.y}
          hasSelection={!!termRef.current?.hasSelection()}
          labels={ctx}
          onClose={() => setCtxMenu(null)}
          onCopy={doCopy}
          onPaste={doPaste}
          onSelectAll={doSelectAll}
          onClear={doClear}
        />
      )}
      {suggestion && !historySearch && (
        <div
          style={{
            position: "absolute",
            bottom: 4,
            right: 8,
            background: "rgba(10,16,32,0.85)",
            border: "1px solid #2a3a4a",
            borderRadius: 4,
            padding: "2px 8px",
            fontSize: 11,
            color: "#9cf",
            fontFamily: "monospace",
            maxWidth: "70%",
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
            pointerEvents: "none",
          }}
        >
          ⇧→ {suggestion}
        </div>
      )}
      {historySearch && (
        <HistorySearchOverlay
          onClose={() => setHistorySearch(false)}
          onPick={(cmd) => {
            // 현재 입력 라인을 Ctrl-U로 비우고 선택 명령 입력 (Enter는 사용자가).
            sendToSessionRef.current?.("\x15" + cmd);
            lineBufRef.current = cmd;
            suggestionRef.current = null;
            setSuggestion(null);
            setHistorySearch(false);
            termRef.current?.focus();
          }}
        />
      )}
    </div>
  );
}

function TerminalSearchOverlay({
  labels,
  onFind,
  onClose,
}: {
  labels: { searchPlaceholder: string };
  onFind: (query: string, dir: "next" | "prev") => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const btnStyle: React.CSSProperties = {
    background: "#2a2a32",
    color: "#ccc",
    border: "1px solid #3a3a44",
    borderRadius: 4,
    padding: "0 8px",
    height: 26,
    cursor: "pointer",
    fontSize: 14,
  };

  return (
    <div
      style={{
        position: "absolute",
        top: 8,
        right: 12,
        zIndex: 60,
        display: "flex",
        alignItems: "center",
        gap: 4,
        background: "#16161c",
        border: "1px solid #3a3a44",
        borderRadius: 6,
        boxShadow: "0 4px 16px rgba(0,0,0,0.4)",
        padding: 4,
      }}
    >
      <input
        ref={inputRef}
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          onFind(e.target.value, "next");
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") onClose();
          else if (e.key === "Enter") {
            e.preventDefault();
            onFind(q, e.shiftKey ? "prev" : "next");
          }
        }}
        placeholder={labels.searchPlaceholder}
        style={{
          width: 200,
          background: "#101015",
          border: "1px solid #444",
          color: "#fff",
          borderRadius: 4,
          padding: "4px 8px",
          fontSize: 13,
          height: 26,
          boxSizing: "border-box",
        }}
      />
      <button style={btnStyle} title="Previous (⇧Enter)" onClick={() => onFind(q, "prev")}>
        ↑
      </button>
      <button style={btnStyle} title="Next (Enter)" onClick={() => onFind(q, "next")}>
        ↓
      </button>
      <button style={btnStyle} title="Close (Esc)" onClick={onClose}>
        ✕
      </button>
    </div>
  );
}

function TerminalContextMenu({
  x,
  y,
  hasSelection,
  labels,
  onClose,
  onCopy,
  onPaste,
  onSelectAll,
  onClear,
}: {
  x: number;
  y: number;
  hasSelection: boolean;
  labels: { copy: string; paste: string; selectAll: string; clear: string };
  onClose: () => void;
  onCopy: () => void;
  onPaste: () => void;
  onSelectAll: () => void;
  onClear: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // window 레벨로 바깥 클릭/우클릭/ESC를 잡는다(오버레이 div는 stacking context에 따라
    // AI 패널·탭바를 못 덮어 안 닫히는 문제가 있어 window 리스너로 처리).
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    // 메뉴를 띄운 그 우클릭이 즉시 닫지 않도록 다음 tick에 바인딩.
    // 캡처 단계(true)로 — xterm이 mousedown을 가로채도 바깥 클릭을 먼저 잡아 닫는다.
    const tid = setTimeout(() => {
      window.addEventListener("mousedown", onDown, true);
      window.addEventListener("keydown", onKey, true);
    }, 0);
    return () => {
      clearTimeout(tid);
      window.removeEventListener("mousedown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const items: { label: string; onClick: () => void; disabled?: boolean }[] = [
    { label: labels.copy, onClick: onCopy, disabled: !hasSelection },
    { label: labels.paste, onClick: onPaste },
    { label: labels.selectAll, onClick: onSelectAll },
    { label: labels.clear, onClick: onClear },
  ];

  // 화면 밖으로 넘치지 않게 대략 보정.
  const left = Math.min(x, window.innerWidth - 180);
  const top = Math.min(y, window.innerHeight - 160);

  return (
    <div
      ref={ref}
      role="menu"
      style={{
        position: "fixed",
        left,
        top,
        zIndex: 1501,
        minWidth: 160,
        background: "#23232a",
        border: "1px solid #3a3a44",
        borderRadius: 6,
        boxShadow: "0 6px 24px rgba(0,0,0,0.45)",
        padding: 4,
        fontSize: 13,
        userSelect: "none",
      }}
    >
      {items.map((it, i) => (
        <div
          key={i}
          onClick={() => {
            if (!it.disabled) it.onClick();
          }}
          style={{
            padding: "6px 12px",
            borderRadius: 4,
            color: it.disabled ? "#666" : "#e6e6e6",
            cursor: it.disabled ? "default" : "pointer",
          }}
          onMouseEnter={(e) => {
            if (!it.disabled)
              (e.currentTarget as HTMLDivElement).style.background = "#34343e";
          }}
          onMouseLeave={(e) => {
            (e.currentTarget as HTMLDivElement).style.background = "transparent";
          }}
        >
          {it.label}
        </div>
      ))}
    </div>
  );
}

function HistorySearchOverlay({
  onClose,
  onPick,
}: {
  onClose: () => void;
  onPick: (cmd: string) => void;
}) {
  const t = useT(STR);
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const results = searchHistory(q);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    inputRef.current?.focus();
  }, []);
  useEffect(() => {
    setSel(0);
  }, [q]);

  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        background: "rgba(0,0,0,0.45)",
        display: "flex",
        alignItems: "flex-end",
        zIndex: 50,
      }}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "100%",
          background: "#16161c",
          borderTop: "1px solid #4a9eff",
          padding: 8,
          maxHeight: "60%",
          display: "flex",
          flexDirection: "column",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
          <span style={{ fontSize: 11, color: "#9cf" }}>(reverse-i-search)</span>
          <input
            ref={inputRef}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") onClose();
              else if (e.key === "Enter") {
                if (results[sel]) onPick(results[sel]);
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                setSel((s) => Math.min(s + 1, results.length - 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setSel((s) => Math.max(s - 1, 0));
              }
            }}
            placeholder={t.historyPlaceholder}
            style={{
              flex: 1,
              background: "#101015",
              border: "1px solid #444",
              color: "#fff",
              borderRadius: 4,
              padding: "5px 8px",
              fontSize: 12,
              fontFamily: "monospace",
            }}
          />
        </div>
        <div style={{ overflowY: "auto" }}>
          {results.length === 0 && (
            <div style={{ color: "#789", fontSize: 12, padding: 8 }}>{t.noHistoryMatch}</div>
          )}
          {results.map((cmd, i) => (
            <div
              key={i}
              onClick={() => onPick(cmd)}
              style={{
                padding: "4px 8px",
                fontFamily: "monospace",
                fontSize: 12,
                color: i === sel ? "#fff" : "#cdd",
                background: i === sel ? "#094771" : "transparent",
                cursor: "pointer",
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              {cmd}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
