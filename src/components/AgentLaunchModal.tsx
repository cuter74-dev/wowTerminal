// 에이전트 띄우기 창 (#203). 작업(위치·폴더·에이전트·첫 지시)을 하나 이상 적으면 작업마다 새 탭을
// 연다. 서버에서는 새 tmux 세션에서 돌아 연결이 끊겨도 계속 일한다(agentLaunch.ts).
import { useEffect, useState } from "react";
import { AGENT_NAMES, type AgentKind } from "../aiActivity";
import { AGENT_COMMANDS, canWorktree, type LaunchTask } from "../agentLaunch";
import { LangDict, useT } from "../i18n";
import type { SshHost } from "../types";

const STR: LangDict<{
  title: string;
  intro: string;
  where: string;
  local: string;
  folder: string;
  agent: string;
  command: string;
  task: string;
  taskPh: string;
  addTask: string;
  remove: string;
  worktree: string;
  worktreeHint: string;
  needFolder: string;
  cancel: string;
  launch: (n: number) => string;
}> = {
  en: { title: "Launch agents", intro: "Each task opens a new tab. On a server it runs in a new tmux session, so it keeps working when you disconnect.", where: "Where", local: "This computer", folder: "Folder", agent: "Agent", command: "Command", task: "First instruction", taskPh: "Optional — leave empty to just start the agent", addTask: "Add task", remove: "Remove", worktree: "Separate git worktree for each task", worktreeHint: "Creates <folder>-<name> next to the folder on a new branch wt/<name>, so agents don't edit the same files.", needFolder: "A worktree needs a named folder (not ~).", cancel: "Cancel", launch: (n) => (n === 1 ? "Launch" : `Launch ${n}`) },
  ko: { title: "에이전트 띄우기", intro: "작업마다 새 탭이 열립니다. 서버에서는 새 tmux 세션에서 돌아 연결이 끊겨도 계속 일합니다.", where: "위치", local: "이 컴퓨터", folder: "폴더", agent: "에이전트", command: "명령", task: "첫 지시", taskPh: "비워 두면 에이전트만 띄웁니다", addTask: "작업 추가", remove: "빼기", worktree: "작업마다 git worktree 따로 만들기", worktreeHint: "폴더 옆에 <폴더>-<이름>을 만들고 새 브랜치 wt/<이름>에서 일합니다. 에이전트끼리 같은 파일을 고치지 않습니다.", needFolder: "worktree는 이름 있는 폴더에서만 만들 수 있습니다(~ 제외).", cancel: "취소", launch: (n) => (n === 1 ? "띄우기" : `${n}개 띄우기`) },
  es: { title: "Lanzar agentes", intro: "Cada tarea abre una pestaña nueva. En un servidor se ejecuta en una sesión tmux nueva, así sigue trabajando aunque te desconectes.", where: "Dónde", local: "Este equipo", folder: "Carpeta", agent: "Agente", command: "Comando", task: "Primera instrucción", taskPh: "Opcional: déjala vacía para solo iniciar el agente", addTask: "Añadir tarea", remove: "Quitar", worktree: "Un git worktree aparte para cada tarea", worktreeHint: "Crea <carpeta>-<nombre> junto a la carpeta en una rama nueva wt/<nombre>, para que los agentes no editen los mismos archivos.", needFolder: "Un worktree necesita una carpeta con nombre (no ~).", cancel: "Cancelar", launch: (n) => (n === 1 ? "Lanzar" : `Lanzar ${n}`) },
  zh: { title: "启动代理", intro: "每个任务打开一个新标签页。在服务器上会在新的 tmux 会话中运行，断开连接后仍继续工作。", where: "位置", local: "这台电脑", folder: "文件夹", agent: "代理", command: "命令", task: "第一条指令", taskPh: "可选——留空则只启动代理", addTask: "添加任务", remove: "移除", worktree: "每个任务使用单独的 git worktree", worktreeHint: "在文件夹旁创建 <文件夹>-<名称>，并在新分支 wt/<名称> 上工作，代理之间不会改同一批文件。", needFolder: "worktree 需要一个有名称的文件夹（不能是 ~）。", cancel: "取消", launch: (n) => (n === 1 ? "启动" : `启动 ${n} 个`) },
  ja: { title: "エージェントを起動", intro: "タスクごとに新しいタブが開きます。サーバーでは新しい tmux セッションで動くので、切断しても作業を続けます。", where: "場所", local: "このコンピューター", folder: "フォルダー", agent: "エージェント", command: "コマンド", task: "最初の指示", taskPh: "任意 — 空ならエージェントを起動するだけ", addTask: "タスクを追加", remove: "削除", worktree: "タスクごとに別の git worktree を作る", worktreeHint: "フォルダーの隣に <フォルダー>-<名前> を作り、新しいブランチ wt/<名前> で作業します。エージェント同士が同じファイルを編集しません。", needFolder: "worktree には名前のあるフォルダーが必要です（~ は不可）。", cancel: "キャンセル", launch: (n) => (n === 1 ? "起動" : `${n} 件起動`) },
  ru: { title: "Запустить агентов", intro: "Каждая задача открывает новую вкладку. На сервере она работает в новой сессии tmux и продолжает работу после отключения.", where: "Где", local: "Этот компьютер", folder: "Папка", agent: "Агент", command: "Команда", task: "Первое указание", taskPh: "Необязательно — пусто, чтобы просто запустить агента", addTask: "Добавить задачу", remove: "Убрать", worktree: "Отдельный git worktree для каждой задачи", worktreeHint: "Создаёт <папка>-<имя> рядом с папкой в новой ветке wt/<имя>, чтобы агенты не правили одни и те же файлы.", needFolder: "Для worktree нужна папка с именем (не ~).", cancel: "Отмена", launch: (n) => (n === 1 ? "Запустить" : `Запустить ${n}`) },
  fr: { title: "Lancer des agents", intro: "Chaque tâche ouvre un nouvel onglet. Sur un serveur, elle tourne dans une nouvelle session tmux et continue même si vous vous déconnectez.", where: "Où", local: "Cet ordinateur", folder: "Dossier", agent: "Agent", command: "Commande", task: "Première instruction", taskPh: "Facultatif — laissez vide pour seulement lancer l'agent", addTask: "Ajouter une tâche", remove: "Retirer", worktree: "Un git worktree séparé par tâche", worktreeHint: "Crée <dossier>-<nom> à côté du dossier sur une nouvelle branche wt/<nom>, pour que les agents ne modifient pas les mêmes fichiers.", needFolder: "Un worktree demande un dossier nommé (pas ~).", cancel: "Annuler", launch: (n) => (n === 1 ? "Lancer" : `Lancer ${n}`) },
  de: { title: "Agenten starten", intro: "Jede Aufgabe öffnet einen neuen Tab. Auf einem Server läuft sie in einer neuen tmux-Sitzung und arbeitet weiter, auch wenn du die Verbindung trennst.", where: "Wo", local: "Dieser Computer", folder: "Ordner", agent: "Agent", command: "Befehl", task: "Erste Anweisung", taskPh: "Optional – leer lassen, um nur den Agenten zu starten", addTask: "Aufgabe hinzufügen", remove: "Entfernen", worktree: "Eigener git worktree pro Aufgabe", worktreeHint: "Legt <Ordner>-<Name> neben dem Ordner auf einem neuen Branch wt/<Name> an, damit Agenten nicht dieselben Dateien bearbeiten.", needFolder: "Ein worktree braucht einen benannten Ordner (nicht ~).", cancel: "Abbrechen", launch: (n) => (n === 1 ? "Starten" : `${n} starten`) },
  vi: { title: "Chạy tác tử", intro: "Mỗi việc mở một tab mới. Trên máy chủ, nó chạy trong một phiên tmux mới nên vẫn làm tiếp khi bạn ngắt kết nối.", where: "Ở đâu", local: "Máy này", folder: "Thư mục", agent: "Tác tử", command: "Lệnh", task: "Chỉ dẫn đầu tiên", taskPh: "Không bắt buộc — để trống để chỉ chạy tác tử", addTask: "Thêm việc", remove: "Bỏ", worktree: "Mỗi việc một git worktree riêng", worktreeHint: "Tạo <thư mục>-<tên> cạnh thư mục trên nhánh mới wt/<tên>, để các tác tử không sửa cùng tệp.", needFolder: "Worktree cần một thư mục có tên (không phải ~).", cancel: "Hủy", launch: (n) => (n === 1 ? "Chạy" : `Chạy ${n}`) },
  id: { title: "Jalankan agen", intro: "Setiap tugas membuka tab baru. Di server, tugas berjalan di sesi tmux baru sehingga tetap bekerja saat Anda terputus.", where: "Lokasi", local: "Komputer ini", folder: "Folder", agent: "Agen", command: "Perintah", task: "Instruksi pertama", taskPh: "Opsional — kosongkan untuk hanya menjalankan agen", addTask: "Tambah tugas", remove: "Hapus", worktree: "git worktree terpisah untuk tiap tugas", worktreeHint: "Membuat <folder>-<nama> di samping folder pada cabang baru wt/<nama>, agar agen tidak mengubah berkas yang sama.", needFolder: "Worktree perlu folder bernama (bukan ~).", cancel: "Batal", launch: (n) => (n === 1 ? "Jalankan" : `Jalankan ${n}`) },
  hi: { title: "एजेंट चलाएँ", intro: "हर काम एक नया टैब खोलता है। सर्वर पर यह नए tmux सेशन में चलता है, इसलिए कनेक्शन टूटने पर भी काम जारी रहता है।", where: "कहाँ", local: "यह कंप्यूटर", folder: "फ़ोल्डर", agent: "एजेंट", command: "कमांड", task: "पहला निर्देश", taskPh: "वैकल्पिक — खाली छोड़ें तो बस एजेंट शुरू होगा", addTask: "काम जोड़ें", remove: "हटाएँ", worktree: "हर काम के लिए अलग git worktree", worktreeHint: "फ़ोल्डर के पास नई ब्रांच wt/<नाम> पर <फ़ोल्डर>-<नाम> बनाता है, ताकि एजेंट एक ही फ़ाइलें न बदलें।", needFolder: "worktree के लिए नाम वाला फ़ोल्डर चाहिए (~ नहीं)।", cancel: "रद्द करें", launch: (n) => (n === 1 ? "चलाएँ" : `${n} चलाएँ`) },
};

const KINDS: AgentKind[] = ["claude", "codex", "gemini"];
const LAST_KEY = "wowterminal.agentLaunch.last";

type Draft = Omit<LaunchTask, "worktree">;

function loadLast(): Partial<Draft> {
  try {
    const v = JSON.parse(localStorage.getItem(LAST_KEY) ?? "{}");
    return typeof v === "object" && v ? v : {};
  } catch {
    return {};
  }
}

export function AgentLaunchModal({
  hosts,
  allowLocal,
  defaultWhere,
  defaultFolder,
  onLaunch,
  onClose,
}: {
  hosts: SshHost[];
  allowLocal: boolean;
  /** 지금 탭의 위치("local" 또는 호스트 id). */
  defaultWhere: string | null;
  /** 지금 탭의 폴더(알면). */
  defaultFolder: string | null;
  onLaunch: (tasks: LaunchTask[]) => void;
  onClose: () => void;
}) {
  const t = useT(STR);
  const [tasks, setTasks] = useState<Draft[]>(() => {
    const last = loadLast();
    const whereOk = (w: string | null | undefined) =>
      !!w && ((w === "local" && allowLocal) || hosts.some((h) => h.id === w));
    const where = whereOk(defaultWhere) ? defaultWhere! : whereOk(last.where) ? last.where! : allowLocal ? "local" : (hosts[0]?.id ?? "local");
    const agent = last.agent && KINDS.includes(last.agent) ? last.agent : "claude";
    return [
      {
        where,
        folder: defaultFolder || (last.where === where && last.folder) || "~",
        agent,
        command: last.agent === agent && last.command ? last.command : AGENT_COMMANDS[agent],
        task: "",
      },
    ];
  });
  const [worktree, setWorktree] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const set = (i: number, p: Partial<Draft>) => setTasks((ts) => ts.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const badWorktree = worktree && tasks.some((x) => !canWorktree(x.folder));
  const ready = tasks.length > 0 && !badWorktree && tasks.every((x) => x.folder.trim() || x.where === "local");
  const go = () => {
    if (!ready) return;
    const last = tasks[tasks.length - 1];
    try {
      localStorage.setItem(LAST_KEY, JSON.stringify({ where: last.where, folder: last.folder, agent: last.agent, command: last.command }));
    } catch {
      /* 저장 못 해도 띄우기는 한다 */
    }
    onLaunch(tasks.map((x) => ({ ...x, worktree })));
  };

  const label: React.CSSProperties = { fontSize: 11, color: "#8b949e", display: "block", marginBottom: 3 };
  const field: React.CSSProperties = {
    width: "100%",
    boxSizing: "border-box",
    background: "#121216",
    border: "1px solid #3a3a44",
    borderRadius: 5,
    color: "#e6e6e6",
    fontSize: 12,
    padding: "5px 7px",
    outline: "none",
  };
  const btn: React.CSSProperties = { border: "1px solid #3a3a44", background: "#22222a", color: "#cdd3da", borderRadius: 5, fontSize: 12, padding: "5px 12px", cursor: "pointer" };

  return (
    <div
      onMouseDown={onClose}
      style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.45)", display: "flex", alignItems: "flex-start", justifyContent: "center", paddingTop: "8vh", zIndex: 1200 }}
    >
      <div
        role="dialog"
        aria-label={t.title}
        data-testid="agent-launch-modal"
        onMouseDown={(e) => e.stopPropagation()}
        style={{ width: 540, maxWidth: "calc(100vw - 32px)", maxHeight: "80vh", display: "flex", flexDirection: "column", background: "#16161c", border: "1px solid #3a3a44", borderRadius: 8, boxShadow: "0 8px 32px rgba(0,0,0,0.5)", overflow: "hidden" }}
      >
        <div style={{ padding: "10px 14px", borderBottom: "1px solid #2a2a30" }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: "#cdd" }}>{t.title}</div>
          <div style={{ fontSize: 11, color: "#8b949e", marginTop: 3, lineHeight: 1.5 }}>{t.intro}</div>
        </div>
        <div style={{ overflowY: "auto", flex: 1, padding: "8px 14px" }}>
          {tasks.map((x, i) => (
            <div key={i} data-testid="agent-launch-task" style={{ padding: "8px 0 10px", borderBottom: i < tasks.length - 1 ? "1px solid #24242b" : "none" }}>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1.4fr", gap: 8 }}>
                <label>
                  <span style={label}>{t.where}</span>
                  <select value={x.where} data-testid="launch-where" onChange={(e) => set(i, { where: e.target.value })} style={field}>
                    {allowLocal && <option value="local">{t.local}</option>}
                    {hosts.map((h) => (
                      <option key={h.id} value={h.id}>
                        {h.name || h.host}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span style={label}>{t.folder}</span>
                  <input value={x.folder} data-testid="launch-folder" onChange={(e) => set(i, { folder: e.target.value })} placeholder="~/project" style={field} />
                </label>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1.4fr", gap: 8, marginTop: 8 }}>
                <label>
                  <span style={label}>{t.agent}</span>
                  <select
                    value={x.agent}
                    data-testid="launch-agent"
                    onChange={(e) => {
                      const agent = e.target.value as AgentKind;
                      set(i, { agent, command: AGENT_COMMANDS[agent] });
                    }}
                    style={field}
                  >
                    {KINDS.map((k) => (
                      <option key={k} value={k}>
                        {AGENT_NAMES[k]}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span style={label}>{t.command}</span>
                  <input value={x.command} data-testid="launch-command" onChange={(e) => set(i, { command: e.target.value })} style={{ ...field, fontFamily: "monospace" }} />
                </label>
              </div>
              <label style={{ display: "block", marginTop: 8 }}>
                <span style={label}>{t.task}</span>
                <textarea value={x.task} data-testid="launch-task" rows={2} placeholder={t.taskPh} onChange={(e) => set(i, { task: e.target.value })} style={{ ...field, resize: "vertical", fontFamily: "inherit" }} />
              </label>
              {tasks.length > 1 && (
                <button type="button" onClick={() => setTasks((ts) => ts.filter((_, j) => j !== i))} style={{ ...btn, fontSize: 11, padding: "2px 8px", marginTop: 6 }}>
                  {t.remove}
                </button>
              )}
            </div>
          ))}
          <button
            type="button"
            data-testid="launch-add"
            onClick={() => setTasks((ts) => [...ts, { ...ts[ts.length - 1], task: "" }])}
            style={{ ...btn, fontSize: 11, marginTop: 6 }}
          >
            + {t.addTask}
          </button>
          <label style={{ display: "flex", alignItems: "flex-start", gap: 6, marginTop: 12, fontSize: 12, color: "#cdd3da", cursor: "pointer" }}>
            <input type="checkbox" data-testid="launch-worktree" checked={worktree} onChange={(e) => setWorktree(e.target.checked)} style={{ marginTop: 2 }} />
            <span>
              {t.worktree}
              <span style={{ display: "block", fontSize: 11, color: badWorktree ? "#e3a341" : "#8b949e", marginTop: 2, lineHeight: 1.5 }}>
                {badWorktree ? t.needFolder : t.worktreeHint}
              </span>
            </span>
          </label>
        </div>
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, padding: "10px 14px", borderTop: "1px solid #2a2a30" }}>
          <button type="button" onClick={onClose} style={btn}>
            {t.cancel}
          </button>
          <button type="button" data-testid="launch-go" disabled={!ready} onClick={go} style={{ ...btn, background: ready ? "#2b4a7a" : "#22222a", borderColor: ready ? "#3d64a0" : "#3a3a44", opacity: ready ? 1 : 0.6 }}>
            {t.launch(tasks.length)}
          </button>
        </div>
      </div>
    </div>
  );
}
