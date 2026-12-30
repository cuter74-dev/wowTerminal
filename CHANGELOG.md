# Changelog

This file records the notable changes per version of wowTerminal.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versioning follows [Semantic Versioning (SemVer)](https://semver.org/).

Categories: **Added** (new features) · **Changed** (behavior changes) · **Fixed** (bug fixes) · **Removed** (removed features)

## [Unreleased]

### Fixed
- AI panel: pressing Enter to commit a Korean (IME) composition no longer sends the message early and drops the last syllable (#206)

## [0.23.0] — 2026-12-11

### Added
- **Answer and instruct AI agents from the Agents list.** An agent waiting on a permission prompt or a question shows the question and its options right in the list; click one to answer without switching tabs. Expand any agent to see the last lines of its screen and send it an instruction, or tick several agents and send them the same instruction at once (agents waiting on a question are skipped, since typed text would be read as menu keys). (#203)
- **Agents in tmux sessions on your servers show up too.** For servers with an open SSH tab, the app reads every tmux pane over the same connection the file browser uses and lists the agents no tab is showing, marked "tmux". You can answer and instruct them from the list, get a notification when one starts waiting or finishes, and click one to open a tab attached to that session. Turn it off at the bottom of the list. Servers reached through a jump host, or whose password isn't saved, are listed as not readable. (#203)
- **Launch agents.** "Launch agents" in the Agents list opens a dialog: one or more tasks, each with a place (this computer or a saved server), folder, agent (Claude Code, Codex, Gemini CLI), command and first instruction. Each task opens a new tab; on a server it starts in a new tmux session (never typed into an existing one), so it keeps working when you disconnect. Optionally each task gets its own git worktree next to the folder on a new branch. (#203)
- **SSH tabs remember the tmux session you are in, however you got there.** Typing `tmux attach` yourself, using an alias, or switching sessions inside tmux now works like picking a session with ⌘⇧K: when the connection drops and you press Enter to reconnect, or when the app restarts, the tab goes back into that session. The name is read from tmux's status line and checked against the server's session list; detaching, or the session ending, makes the tab forget it. (#202)

### Fixed
- **Terminals work again after logging out and back in on macOS.** The session daemon kept running across a logout, and every shell it owned or started afterwards was left in the old login: it could not look up the user name (`whoami` printed `501`) or resolve host names, so the internet and SSH by name failed, and reopening the app did not help. The app now notices a daemon that was started before the current login, ends it the way the logout should have, starts a fresh one, and restored tabs say why they were opened anew. Tmux sessions are reattached as before. (#205)
- **Claude Code sessions with a name are recognised as agents.** A named session shows its name in the input box border, and such sessions were missing from the Agents list and tab markers. (#203)
- **A remembered tmux session is kept after a restart that reconnects to a still-running SSH session.** The next reconnect after such a restart used to open a plain shell instead of going back into tmux. (#202)

## [0.22.4] — 2026-12-03

### Added
- **Usage details when you click the AI usage bar** (desktop). A panel opens above the bar with, for each signed-in plan (Claude, Codex, Gemini), every limit as a bar with its percent and reset time, how long until the next reset, where you will land at the current pace (or when you would run out), a small graph of the last 24 hours (5-hour limits) or 7 days (weekly limits), and a link to that company's usage page. The graph history is kept only on this computer. A pay-as-you-go section shows the tokens the AI assistant used today and this month through the OpenAI, Anthropic and Gemini APIs. Esc or a click outside closes it. (#200)
- **Use Claude, GPT or Gemini in the AI assistant with your own API key (pay as you go).** The backend presets now include OpenAI, Anthropic (Claude) and Google Gemini with each company's official OpenAI-compatible address, a current default model and a "Get an API key" link; the Claude preset no longer asks for a separate gateway. The model list works for Anthropic and Gemini, and uses the saved key when you edit a backend. The key stays in the app's secret store. (#201)
- **Groundwork for a Flatpak (Flathub) build.** When wowTerminal runs inside the Flatpak sandbox, local tabs start your own login shell on the host through `flatpak-spawn --host` (so your shell, tmux, Claude Code and other tools are there), shell integration files are kept where the host can read them, and the app does not try to update itself (Flathub does). Nothing changes outside Flatpak. (#198)
- **Install with Homebrew on macOS.** `brew tap cuter74-dev/tap`, `brew trust cuter74-dev/tap` (Homebrew 7+ asks once), then `brew install --cask wowterminal`. The README and the getting-started guide now have an Install section with every download option. (#197)

### Fixed
- **tmux and other full-screen programs no longer draw in only part of the terminal.** Size changes sent in quick succession (when the app starts, reconnects, or the window changes size) could reach the session in the wrong order, leaving the server with an old, smaller size, so tmux drew at 80x24 while the rest showed old text. Sizes are now sent one at a time and always end at the current size, and a terminal re-sends its size when its tab is shown again or the window comes back to the front. (#196)

## [0.22.3] — 2026-11-20

### Fixed
- **Deleting asks first again.** Deleting an SSH group, tag or key, an AI backend, or a file or folder on a server in the file browser went ahead without the confirmation dialog on macOS, Windows and Linux. The dialog now appears and nothing is deleted unless you confirm. (#195)
- **Fewer false error reports.** Typing into or resizing a terminal whose shell or SSH connection had just ended no longer files an error report, and reports now show the actual error text instead of a generic prefix. (#195)

## [0.22.2] — 2026-11-16

### Fixed
- **Agents that were running before a restart are detected again.** After the app restarts (for example to update) and reconnects to a running session, it now asks the program in it to redraw, so Claude Code started before the restart shows ✻ / ? on its tab and appears in the agents list. (#193)
- **Reconnected tabs no longer repeat old side effects.** The old output shown again after a restart no longer copies old text to the clipboard, raises old notifications or bells again, answers old terminal queries into the running program, or reports an agent as "finished" on startup. (#193)
- **Notifications and new-tab names follow your language.** Desktop notifications ("AI finished — waiting for you", command finished) and the first tab's name were always in English, whatever language you chose in Settings. (#193)

## [0.22.1] — 2026-11-14

### Changed
- **Updates are found while the app stays open.** The desktop app used to check only at launch; it now also checks every 4 hours and after the computer wakes from sleep. A bar under the tabs offers "Restart to update" or "Later" and says whether your terminals and SSH sessions carry on (macOS, Linux) or close (Windows); it never restarts on its own. When the app is in the background you also get one notification per version. (#188)

### Added
- **Paste an image into an SSH tab.** With only an image on the clipboard (for example a screenshot), ⌘V in an SSH tab uploads it to a private temp folder on the server over the same connection and types its path — handy for giving Claude Code on a server a screenshot. Text paste and local tabs are unchanged; images up to 10 MB. (#192)
- **Startup command per host.** Set a command such as `cd ~/proj && claude` in the host form and it runs once in each new session — inside a newly created tmux session if the host uses tmux, never typed into an existing one. Restored tabs and reconnects don't run it again. (#191)
- **SSH agent forwarding per host** (like `ssh -A`), off by default, with a note that the server's admins can use your agent while you're connected. (#191)
- **Shift+Enter inserts a newline in Claude Code, Codex and Gemini CLI.** In a tab where an agent is running, Shift+Enter now sends Ctrl+J, which all three treat as a newline; plain shells are unchanged. (#190)
- **Option as Meta (macOS).** A new terminal setting makes ⌥ act as Meta, so Claude Code's ⌥ shortcuts (⌥+Enter newline, ⌥+P model and so on) work. Off by default so ⌥ still types special characters. (#190)
- **Agents report their own status.** wowTerminal now answers Claude Code's status query (OSC 7501), so Claude Code 2.1.295 and later tell the agents list directly whether they are working, waiting for you or done, with progress when available; screen reading remains the fallback (for example inside tmux). Notifications that programs send with OSC 9, OSC 777 or OSC 99 become desktop notifications, and a bell in a background tab marks the tab. (#189)

### Fixed
- **"Check for updates" in Settings now actually checks.** It used to say you were on the latest version without checking. It now reports a new version (and brings back the update bar if you had dismissed it), says you're up to date, or says it couldn't check. (#188)
- **Claude Code's "trust this folder" prompt now counts as waiting for you** in the agents list and tab marker. (#188)
- **Agent status over SSH and inside tmux on servers without a default locale.** wowTerminal now passes a UTF-8 locale to the server like `ssh` does (your `LANG`, or `LC_CTYPE=C.UTF-8` when the app has none), and gives local shells your system locale when `LANG` is unset. Without it, tmux replaced characters such as `❯` and `…` with `_`, garbling Claude Code and hiding its status. (#189)

## [0.22.0] — 2026-11-13

### Added
- **Agents list in the left panel.** A third segment next to Servers and Files lists every AI coding agent running in your terminals (Claude Code, Codex, Gemini CLI) with its state (waiting for you, finished, working or idle) and for how long. Click a row to jump to that tab and pane. (#187)
- **See when an agent is waiting for you.** Permission prompts and questions from Claude Code, Codex and Gemini CLI are recognised on screen: the tab shows an amber "?", and you get a desktop notification when an agent in another tab starts waiting. Works locally, over SSH and inside tmux, with nothing to set up. (#187)

### Fixed
- **The working marker no longer sticks after an agent exits.** The last spinner line left on screen after `/exit` was still read as "working"; in local tabs the agent is also cleared the moment the shell prompt returns. (#187)
- **Copying from tmux, vim or Claude Code in the terminal (OSC 52) now reaches the clipboard on macOS.** The macOS webview refuses clipboard writes that don't come straight from a key press or click, so these copies were silently lost; the app now writes them through the native clipboard instead. (#186)
- **Saving, duplicating or importing SSH hosts and adding quick commands work on older Android WebViews.** They failed with "crypto.randomUUID is not a function" on WebViews older than Chrome 92. (#186)
- **A refused clipboard copy or paste no longer turns into an error report**, and "Copied" only shows when the copy actually worked. (#186)

## [0.21.11] — 2026-11-12

### Changed
- **Error reports use a new collection key.** Versions up to 0.21.10 report to the old key, which will be switched off after this release — so the input diagnostic that builds up to 0.21.5 still carry (removed in 0.21.6, #177) can no longer deliver anything. Update to keep sending error reports. (#182)
- **AI usage meters now use each provider's color** (Claude orange, Codex green, Gemini blue), turning red only when a limit is 85% used; the percentage still turns amber from 60% and red from 85%. (#185)

### Fixed
- **With "Send error reports" off, nothing is sent even right after launch.** The error reporter is no longer started at all when the setting is off; before, an error in the first moments of startup could still have been reported. (#182)

## [0.21.10] — 2026-11-12

### Changed
- **The AI usage bar now draws a small meter for each limit** — green, amber from 60%, red from 85% — with each provider's name in its brand color, so you can read it at a glance. (#184)

## [0.21.9] — 2026-11-12

### Added
- **AI plan usage at the bottom of the window** (desktop). If Claude Code, OpenAI Codex or Gemini CLI is signed in on this computer, the bar shows how much of the plan's limits is used — Claude and Codex 5-hour and weekly, Gemini per model — with reset times on hover; click to refresh. It uses each CLI's existing sign-in and asks only that company's server; nothing is stored or sent elsewhere. Settings → General → "Show AI plan usage" turns it off. (#181)
- **Tabs show when an AI agent is working.** A slowly turning ✻ appears on a tab while Claude Code, Codex or Gemini CLI is working in it (also inside tmux and over SSH — it reads the agent's own status line on screen, no setup needed). When the agent finishes in a tab you aren't looking at, the tab gets the alert dot and a desktop notification. (#180)

### Fixed
- **Files panel showed "channel: canonicalize: session closed" after reconnecting to a server.** After the network dropped (sleep, Wi-Fi change) the app kept reusing the dead file connection. It now checks the connection and reconnects. (#183)

## [0.21.8] — 2026-11-11

### Fixed
- **iOS/Android: "Choose…" folder buttons and "Download to…" did nothing.** Choosing a folder isn't available on mobile, so these are no longer shown there (the download folder is set automatically), and a failed folder picker no longer ends up as an unreported error. (#179)

## [0.21.7] — 2026-11-09

### Added
- **Settings → General → "Send error reports"** (on by default). Turning it off stops everything the app sends to the developer's error tracker (GlitchTip) — error reports and the anonymous signal sent at launch — right away and on later launches. The setting explains what is sent and what never is (what you type, the screen, command output, AI conversations). (#178)

## [0.21.6] — 2026-11-09

### Fixed
- **Privacy: error reports no longer include what you type or what's on screen.** On macOS, a leftover input (IME) diagnostic sent up to 4 reports per app run to the project's error tracker (GlitchTip) with recently typed input — which could include a password typed at a `sudo`/`ssh` prompt — a few lines of terminal text and recent output. It is removed. Error reports also no longer carry the computer's name (on iOS, the device name), breadcrumbs (console messages, clicks), or paths, addresses and account names inside error messages. (#177)

## [0.21.5] — 2026-11-09

### Fixed
- **Stray text like `^[[?1;2c` was typed into the running program after the app restarted or updated.** When a tab re-attached to its still-running session, the terminal replayed the old output — including queries a program such as tmux had sent at startup — and sent the answers again, into whatever was running (a tmux pane, an editor, a Claude Code prompt). Replayed output is no longer answered; live queries still are. (#174)

## [0.21.4] — 2026-11-08

### Fixed
- **SSH: reconnecting typed `cd '<last folder>'` into the program running inside tmux.** After a dropped SSH tab was reconnected with Enter, the tab went back into its tmux session and then typed the return-to-folder `cd` — so it landed in, for example, a Claude Code prompt and was sent as a message. The `cd` is now only sent to a plain shell; tmux panes keep their own folder. (#173)
- **AI panel: "Send to terminal" ran the first lines of a multi-line command right away.** Every line break acted as Enter, so a suggested `chmod +x deploy.sh` / `./deploy.sh` ran `chmod` without you pressing Enter. Multi-line commands are now inserted as a paste that the shell holds until you press Enter; if the shell can't hold them (bracketed paste off, e.g. `sh` or older bash), nothing is sent and the panel says so. (#172)

## [0.21.3] — 2026-11-04

### Fixed
- **macOS: text you had typed was deleted when you came back and continued typing in Korean.** For example, write part of a Claude Code prompt, switch to another app or click elsewhere, then come back and type a Korean letter — the earlier text was erased. The terminal now keeps it. (#170)

## [0.21.2] — 2026-11-02

### Fixed
- **The window's close button (X) didn't close the app** since 0.21.0 — on Windows, Alt+F4 didn't either. The check for unsaved files, added with the editor tabs, takes over closing the window, but the app lacked the permission to then close it. It now closes as before, asking first only when a file has unsaved changes. (#169)

## [0.21.1] — 2026-10-30

### Fixed
- **The Files panel opened at your home folder instead of the folder you were working in** — for example inside tmux, or while Claude Code was running. Each terminal tab now has its own tree, which starts at the folder that tab is working in (the tmux pane's folder, or the running program's or shell's folder). It follows the terminal until you move the tree yourself, and **⌂ Working folder** brings it back. (#168)
- **Files dropped onto an SSH terminal always went to the home folder on servers with OpenSSH 9.8 or later**, because the remote folder lookup didn't recognize the newer `sshd-session` process. Dropped files now go to the folder the terminal is working in, including inside tmux, locally and over SSH. (#168)

## [0.21.0] — 2026-10-30

### Added
- **File panel and editor tabs** (desktop). The top of the left panel now switches between **Servers** and **Files**. Files shows the active tab's server (or your Mac) as a folder tree. Click to select, double-click to open in an editor tab, and right-click for download, rename, delete and copy path. The bottom bar has Upload, Download (to your default download folder), New file, New folder and "Both sides" (the previous two-pane browser). You can also drop files from Finder onto the panel to upload them. (#166)
- **Editing is safe by default.**
  - Saving writes a temporary copy next to the file and then swaps it in, so a dropped connection never leaves a half-written file. Permissions are kept, and symlinked files are saved through to the real file.
  - If the file changed on the server since you opened it, saving asks whether to reload the server's version (undo brings yours back), overwrite, or cancel.
  - Large (over 5 MB), binary, non-UTF-8, mixed-line-ending and read-only files open read-only, with the reason shown.
  - Closing a tab or the window, quitting, or restarting for an update asks first if a file has unsaved changes. Edited text is never written to disk.
  - Deleting shows how many files and folders will go and warns that a server has no trash. (#166)
- File tabs sit to the right of a divider after the terminal tabs and look different: a blue ≡ icon and a blue background, versus a black >_ icon for terminals. Each tab also shows a colored dot for its server and its state (● modified, ◌ saving, ⚠ changed on the server, 🔒 read-only). (#166)
- **SSH sessions now survive an app update or restart** (macOS and Linux). Like local shells since 0.20.16, an SSH tab's connection is now held by the background session daemon, so a long-running remote command keeps going while the app relaunches to install an update, and the tab reconnects to the same remote shell with its scrollback, without asking for the password again. Closing a tab still ends its session. Right after updating from an older version, this turns on once the old background service is idle (no local shells left running), so running shells are never interrupted. (#160)

### Fixed
- Detaching a tab into a new window could end that tab's session when the background session daemon was in use. (#160)
- After an app restart that reconnected to a still-running session, the app could type its saved `tmux attach` command into whatever program was running in that session. (#160)
- **Saving from the file browser's quick-edit window could cut or corrupt the file.** The window showed only the first 256 KB, yet saving wrote that back as the whole file, so everything after it was lost — even when you only opened the file and pressed ⌘S/Ctrl+S out of habit. Files that aren't UTF-8 text or are binary had their unreadable bytes replaced, and editing a Windows-style (CRLF) file turned its line endings into LF. Such files now open read-only with the reason shown at the bottom, ⌘S saves only when something changed, and CRLF files keep CRLF. (#165)
- **Dropping a file onto a terminal overwrote a file with the same name** in the shell's current folder without asking (both SSH and local). It is now saved next to it as `name (1).ext`, and the notification shows the name it was saved under. (#165)
- **Changing a remote file's permissions in the file browser emptied the file.** The request also asked the server to reset the file's size, owner and timestamps, so on most servers the file was cut to 0 bytes before the permission change failed with "Operation not permitted" (as root it "succeeded" and left an empty, root-owned file). Only the permissions are sent now. (#167)

### Changed
- ⌘⇧O (Ctrl+Shift+O) now switches the left panel to Files instead of opening the full-screen file browser. That browser is still available as "Both sides" in the Files panel and from the toolbar. (#166)
- **iOS now requires iOS 15.0 or later** (was 14.0). From April 2027, the App Store rejects apps that target anything older, so without this change no further iOS updates could ship. Devices that can't run iOS 15 keep the version they already have. (#155)

## [0.20.19] — 2026-10-29

### Fixed
- **iOS (iPad and iPhone): Korean now composes into syllables in the terminal.** The iOS keyboard builds each syllable by replacing the previous character, which the terminal ignored, so the shell received loose jamo (`ㅎㅏㄴ` instead of `한`). Typing `한글`, deleting within a word, and mixing in numbers now arrive as you see them. (#162)
- **iPad: Korean (Hangul) typed in the terminal never reached the server** — only spaces and Enter got through. iPadOS identifies itself as a Mac, so the app ran Mac-only input handling on iPad, and that handling discarded the individual Hangul letters the iPad keyboard sends. The app now checks the actual operating system, so iPad uses the same input path as iPhone. (#161)

## [0.20.18] — 2026-10-29

### Added
- **Input trace recorder** for reporting typing problems. In the command palette, choose **Record input trace (new tab)**, reproduce the problem (for example, Korean input that comes out wrong), then choose **Stop input trace and save**. The saved file captures exactly which keyboard and input-method events the app received and what it sent to the shell, so the problem can be replayed and fixed precisely. Nothing is sent anywhere automatically, and the new tab warns that everything typed in it is saved, so don't type passwords there. (#158)

### Changed
- **Faster handling of heavy terminal output.** Session scrollback kept for tab detach/re-attach used to shift up to 512 KiB of memory for every ~1 KiB of output once it was full, under a lock shared by all sessions; it's now a ring buffer (about 170x less work in a 10 MB benchmark). (#157)
- **Fewer output events for local shells.** macOS hands terminal output over in ~1 KiB pieces, so dumping a large file or log produced tens of thousands of events to the UI. Output already waiting is now merged (up to 64 KiB) before it's sent, with no added delay for typing echo. In a test with a slow consumer this cut deliveries from 405 to 48 for the same output, with byte-identical content. (#157)

### Fixed
- **Paste from the right-click menu** ignored the shell's bracketed-paste mode, so multi-line text ran line by line the moment it was pasted. It now goes through the same path as `⌘V` / `Ctrl+V`, arriving as one block you can review before pressing Enter. (#156)
- **OSC 8 hyperlinks** printed by programs (e.g. `ls --hyperlink`, `gcc`, `delta`) were handed to the webview's default handler without checking the target. They now open in your browser only for `http`, `https` and `mailto` links; other schemes (`file:`, `javascript:`, app URL schemes) are ignored. When a link's visible text doesn't match its real address, you're shown the address and asked before it opens. (#156)
- **Local bash**: when your `~/.bashrc` already set a `PROMPT_COMMAND` (common with history-sync hooks, prompt themes and distro defaults), the "command started" marker fired as soon as the prompt appeared. Command duration badges then counted the time you spent at the prompt, and long-command notifications fired for quick commands. The marker now fires only when a command actually runs. (#156)
- **macOS Korean input**: on Macs where Korean arrives without composition events, Korean you had already typed on the command line was **erased** if you switched to another app (or otherwise moved focus away) and came back before pressing Enter. The next key sent a run of deletes for everything typed in Korean. Typed text now survives the focus round-trip. Found with the new input trace recorder on a real machine. (#159)

## [0.20.17] — 2026-10-21

### Fixed
- **macOS**: text printed by a remote (or local) program could not be selected or copied while that program had **mouse reporting** enabled — tmux with mouse mode on, vim, htop, Claude Code / Gemini TUIs, and so on. xterm.js forwards the drag to the application unless the "force selection" modifier is held, and on macOS that modifier (`⌥` Option) is off by default, so there was no way out: no selection started, and `⌘C` / right-click → Copy had nothing to copy. Hold **`⌥` Option while dragging** to select regardless of mouse reporting (the Terminal.app / iTerm2 convention; Windows and Linux already had `Shift` + drag). `⌥` + click to move the cursor is unaffected. (#154)

## [0.20.16] — 2026-09-28

### Added
- **Sessions now survive an app update/restart** (local shells, phase 1). A background session daemon owns the PTY, so a shell running Claude Code, Gemini or any long job keeps running when the app relaunches to install an update — the new window re-attaches to the same session and replays its scrollback. Closing a pane or tab still ends its session as before. If the daemon cannot start, the app silently falls back to the previous in-process behaviour. SSH sessions follow in a later phase. (#153)

## [0.20.15] — 2026-09-14

### Added
- SSH: after a dropped connection, pressing Enter to reconnect now returns the shell to the **last remote directory** you were in instead of `$HOME`. The working directory is tracked while the session is alive (via OSC 7 if your shell emits it, otherwise a debounced `/proc` query after each command — no remote config needed) and a `cd` runs on reconnect. Best-effort: falls back to home if the directory is unknown. (#152)

### Changed
- SFTP downloads are much faster on higher-latency links: a large file is now fetched with several concurrent range readers (pipelined SFTP READs) instead of one 64 KB request at a time, the per-request buffer grew to 256 KB, and progress events are throttled so a big transfer no longer floods the UI. Uploads use the larger buffer too. Small files and recursive directory downloads are unchanged. (#151)

## [0.20.14] — 2026-08-24

### Fixed
- **Mobile**: scrollable lists (file browser, host list, etc.) showed no scrollbar — Android WebView draws no overlay scrollbar for inner scroll areas, so lists did not look scrollable and there was nothing to grab. Mobile builds now always show a slim scrollbar on scrollable areas. (#149)

## [0.20.13] — 2026-08-12

### Added
- File browser: default download folder setting (Settings → General; blank = OS Downloads). The local panel opens there, and downloads save straight into the current local panel folder without a dialog — navigate the panel to change the destination, or use the new context-menu item "Download to…" to pick a one-off folder. (#148)

### Fixed
- **macOS Korean input**: mixing scripts on one line (Hangul↔English/digits) sometimes erased the previous on-screen character when Hangul typing resumed. The first jamo pressed inside the 80 ms native-grace window after a `compositionend` was passed to the native path, which sends nothing on 229-only WebViews, so it landed in the textarea unsent; the mirror then adopted it as its "already sent" baseline (#97 paste rule) and the next composition rewind's backspace deleted the wrong character. Unsent IME insertions are now flagged and transmitted instead of baselined. Root-caused from captured diagnostics rings. (#147)

## [0.20.12] — 2026-08-11

### Added
- LLM backend setup: the API key field has a show/hide (👁) toggle, so the actual characters can be checked while typing or pasting. It stays masked by default and the toggle only affects display. (#145)

### Fixed
- **Android**: secrets (LLM API keys, saved SSH passwords/passphrases) silently failed to persist — the keyring crate has no Android backend and fell through to an in-memory mock, so saves "succeeded" but requests went out unauthorized and everything vanished on restart. Android now uses the same encrypted-file store as desktop, keyed by a per-install random secret created in the app's private storage (the protection boundary is the app sandbox, matching desktop's machine-key trade-off). iOS keeps the real keychain. (#146)
- **Android**: fixed the app UI overlapping the system status bar (edge-to-edge insets), restored the real app icon, hid the empty tab bar on mobile, made the crash screen readable with a Reload button, and let the AI panel header wrap so long backend names no longer push the controls off-screen. (#144)

## [0.20.11] — 2026-08-10

### Fixed
- **macOS Korean input**: Backspace stopped working partway while erasing a line that mixed pasted text and Hangul. Two mirror-path holes: (1) once the mirror's textarea ran out of characters, its Backspace produced no input event at all, so `\x7f` never reached the PTY and pasted text (cleared from the textarea by #97) could not be erased; a raw `\x7f` is now sent in that case. (2) The mirror diff compared against the raw textarea value while macOS flips spaces to NBSP mid-erase, producing a spurious "rewind 2 + resend space" per keystroke that tangled with the remote shell's redraw on narrow/wrapped lines; the diff, its saved baseline and the outgoing tail are now all NBSP-normalized so the flip is a no-op. Root-caused from captured diagnostics rings (kd/input/echo/lines). (#143)

## [0.20.10] — 2026-08-10

### Fixed
- **Android**: adding a host failed with an "io error" and nothing was saved. The config directory came from the `dirs` crate, which treats Android like desktop Linux (`$XDG_CONFIG_HOME`/`$HOME/.config`) — neither exists in an Android app process, so every store (hosts, groups, tags, keys, LLM backends, secrets) pointed at an unwritable path. Android now uses Tauri's `app_config_dir` (the app's internal storage); desktop and iOS keep their existing paths, so no installed user's data moves. (#142)
- **Windows**: mouse-wheel scrolling now works in the file browser (file panels, the transfer queue, and remote search results). The terminal was unaffected because xterm handles the wheel in JS; the browser's lists relied on native CSS scrolling, which WebView2 was not delivering to this overlay. The lists now translate wheel events into scrolling directly — the same approach the tab bar has used since #124 — with `preventDefault` so platforms where native scrolling works don't scroll twice. (#141)
- **Korean input**: pressing Space to commit a Hangul syllable sometimes duplicated the syllable (Windows) or swallowed the space (macOS). When the committing Space keydown arrives with `isComposing` and a real keyCode, xterm sends the syllable twice — once immediately on keydown and once from `compositionend`'s delayed re-read of the textarea (Enter avoids this because xterm clears the textarea on CR; Space has no such clear). On macOS composition machines the #100 in-composition guard then dropped the immediate sends, losing the space entirely. The app now swallows that keydown and sends the space itself right after xterm's delayed syllable send, so the order is always "syllable, space", exactly once each. Reproduced and verified with a new self-test case (T7). (#140)

## [0.20.9] — 2026-08-05

### Added
- **File browser**: click a column header to sort by **name, size, or modified time**; clicking the same header again flips the direction, and the active column shows ▲/▼. Folders stay grouped at the top regardless of the sort. Each pane keeps its own sort, remembered across sessions. (#138)
- **File browser**: transferring an item whose name already exists at the destination now asks what to do — **Overwrite** (**Merge** when both sides are folders), **Save as new name** (pre-filled with a free slot such as `report (1).txt`), **Skip**, or **Cancel** — with an "apply to the rest" checkbox so a multi-selection asks only once. Applies to downloads and uploads on every path: the ← / → buttons, the context menu, dragging between panes, and dropping files from the OS. (#137)

### Changed
- Inline autocomplete is now accepted with **`Shift + →`**. `Tab` goes back to being shell completion only, and `→`/`End` stay pure cursor movement — so neither key has to serve two purposes. `Tab` had taken over accepting in #127, which brought back the very clash that made #102 drop it: with a suggestion showing, `Tab` accepted it instead of running the shell's own file/command completion. No shell binds `Shift + →` by default, so it collides with neither. The on-screen hint and the docs, which still said `→` after #127, now match the actual key. (#139)
- **File browser**: downloads no longer overwrite a same-named file silently, and the upload overwrite prompt moved from the browser `confirm()` dialog to the in-app modal — `confirm()` is the same WKWebView family as the `prompt()` that froze in #134, and it only ever covered single files. (#137)
- Release builds now install with `npm ci` instead of `npm install`, pinning dependencies to the lockfile — `npm install` re-resolves caret ranges, so a dependency minor could ship in an auto-update with no source change (the path that produced the xterm 6.0 incident in #85). (#136)

### Fixed
- Terminal: **modifier + arrow keys no longer type stray characters** at the shell prompt. Sequences like `\e[1;2C` (Shift + →) have no shell binding, so the shell consumed the `\e[1` and echoed the rest — `;2C`, `;2D`, `;3D` and friends landed in the command line. Those chords are now swallowed at the prompt; `Shift + →` still accepts an inline suggestion when one is showing. Plain arrows, `⌘↑`/`⌘↓` command jumping, and full-screen apps (vim, `less`, tmux — which handle the sequences properly) are unaffected. (#139)
- **macOS Korean input**: the composition-machine verdict is now stamped with an environment fingerprint (app version + WebView user agent). The `wt.ime.cmp` latch used to outlive app and macOS updates, so a verdict made on the old environment was trusted on the new one — the root cause behind "Korean breaks every time it updates". A fingerprint mismatch now discards the old verdict and re-detects in that session. (#136)
- **SFTP folder download**: remote directory entries are validated as a single path component before being joined to a local path, so a malicious server answering `..`, `/etc/x` or `a/../b` can no longer write outside the destination folder. Recursion is also bounded (depth 64, 200,000 entries) against symlink loops and oversized trees. (#136)

## [0.20.8] — 2026-07-23

### Added
- **File browser**: transfer whole folders (recursive up/download) and multi-select files/folders — Cmd/Ctrl+click to toggle, Shift+click for a range; the ← / → buttons and context menu act on the entire selection. (#135)

### Fixed
- **File browser**: Rename / New folder / New file no longer freeze — the browser `prompt()` dialog (unsupported in Tauri's WKWebView) was replaced with an in-app input modal. (#134)

## [0.20.7] — 2026-07-15

### Fixed
- **macOS Korean input**: jamo were typed separately when the machine's IME reverted to 229-only behavior (after a macOS/input-source change) while a previously saved composition-machine latch kept the custom mirror permanently off. The stale latch now self-heals — if no composition ever starts in a session but printable IME keys accumulate, the mirror re-engages from that keystroke. (#133)

## [0.20.6] — 2026-07-14

### Fixed
- Adding/editing/deleting an LLM backend now updates the AI panel in **all open tabs** immediately — previously only the tab that opened the settings saw the change until a new tab was opened. (#132)

## [0.20.5] — 2026-07-13

### Fixed
- AI panel: after clicking **▶ Send to terminal**, pressing Enter re-inserted the same command (focus stayed on the button). Focus now moves to the terminal pane, so Enter runs the command immediately. (#131)

## [0.20.4] — 2026-07-12

### Added
- AI panel: a 🧠 dropdown overrides the reasoning effort per session (auto = backend setting, or minimal/low/medium/high/max). Values are passed through verbatim, so provider-specific levels (e.g. GLM's `max`, OpenAI's `minimal`) work; the backend registration field is now free-form with suggestions. (#129)

### Fixed
- AI panel: pressing **＋ (new chat)** during an active generation looked dead — the in-flight stream kept repainting the old conversation over the cleared panel. Late stream callbacks are now dropped after ＋ or switching sessions. (#130)
- AI: the backend-level reasoning effort (#123) was never applied on the streaming path — the AI panel streams all requests, so the setting silently did nothing. Now injected on both paths. (#129)

## [0.20.3] — 2026-07-12

### Added
- AI backend presets for **Ollama Cloud** (https://ollama.com/v1) and **LM Studio** (local, http://localhost:1234/v1) — both OpenAI-compatible, pick from the preset dropdown instead of typing the base URL. (#128)

### Changed
- Inline autocomplete is now accepted with **Tab** instead of →/End (which collided with plain cursor movement). Tab accepts when a suggestion is showing, otherwise it falls through to normal shell completion; →/End are pure cursor movement again. (#127)

## [0.20.2] — 2026-07-03

### Added
- Tab bar: click a tab, then switch between tabs with the **←/→ arrow keys** (focus stays on the tab bar; other tab shortcuts still work). (#125)

### Fixed
- Tab bar with many tabs open: tabs now shrink to fit and the **mouse wheel scrolls the bar horizontally** (smooth inertia), the active tab **auto-scrolls into view**, and tab labels no longer get selected while scrolling — previously tabs past the right edge were unreachable. (#124)
- **SSH reconnect** no longer draws the new session on top of the old screen's leftover content — the terminal buffer is cleared on reconnect (tmux still redraws itself via attach). (#126)

## [0.20.1] — 2026-06-29

### Added
- Inline autocomplete now suggests command flags/subcommands from a built-in dictionary (git, docker, claude, kubectl, npm, systemctl, ssh, apt, cargo) — e.g. typing `claude --dangerou` suggests `claude --dangerously-skip-permissions` to accept with →. Works over SSH too (no command execution). (#122)
- LLM backends can set a **reasoning effort** (low / medium / high) for reasoning models (o1 / o3 / gpt-5); left off for regular models. (#123)

### Fixed
- The SSH first-contact host key dialog can now be confirmed with **Enter** (Esc to cancel) — no mouse click needed, so a password login flow proceeds with just the keyboard. (#121)

## [0.20.0] — 2026-06-25

### Added
- Host list groups can now be collapsed/expanded: click the group header to fold its hosts away. The state is remembered per group across restarts, and the chevron (▶/▼) is larger and clearly visible/clickable (previously a tiny non-functional ▾). (#120)

## [0.19.2] — 2026-06-25

### Fixed
- **macOS**: SSH/SFTP connections to local-network hosts (e.g. `192.168.x.x`) no longer fail with `No route to host`. The app bundle now declares `NSLocalNetworkUsageDescription`, so macOS shows the Local Network permission prompt and registers the app under System Settings → Privacy & Security → Local Network instead of silently blocking LAN connections. Existing installs: enable wowTerminal there once. (#119)

## [0.19.1] — 2026-06-24

### Fixed
- **Security**: passwords typed at prompts (sudo, ssh, `passwd`, ssh-key passphrase) no longer leak into the command history or inline autocomplete. The terminal now detects password prompts from the output and excludes that input line from history and suggestions. (#118)

## [0.19.0] — 2026-06-24

### Added
- More actions are now rebindable in **Settings → Shortcuts**: the command palette (previously a fixed ⌘K), open settings, open dashboard, tmux session picker, port forwarding, toggle input broadcast, and open file browser. (#116)
- Settings are now fully keyboard-navigable: the dialog traps Tab focus and shows a visible focus ring, **↓** moves from the tab strip into the controls (and to the next control), **↑** moves back up (and out to the tabs), **←/→** switch tabs, and **Tab** cycles every control — so all settings can be changed without a mouse. (#117)

## [0.18.1] — 2026-06-23

### Changed
- App bundle identifier is now `com.oopnwow.wowterminal` (was `com.wowterminal.app`) — a proper reverse-DNS identifier under the project's own domain, shared by desktop, iPad (iOS) and Android. App data/settings are stored under the `wowterminal` path (not the bundle ID), so macOS settings carry over; on Windows the next update may install alongside the old entry rather than upgrading in place (one-time). (#114)

### Fixed
- iPad (iOS) and Android app icons now use the wowTerminal icon instead of the default Tauri logo. (#114)
- Import/export on mobile failed with "no such file or directory" (e.g. picking a file from iCloud). The picked file is a security-scoped URL that the desktop file path read couldn't open; mobile now reads/writes it via the filesystem plugin, which handles the scope. (#114)
- Imported hosts/groups/tags/LLM backends now appear immediately — previously the import only took effect after restarting the app (desktop and mobile). (#114)
- Mobile: long-pressing the host list no longer selects the text (host info and group names); the row action buttons (incl. delete) are larger and easier to tap; and the list no longer rubber-band-bounces when dragged. (#114)

## [0.18.0] — 2026-06-23

### Added
- Mobile (iPad/Android) touch UI: an on-screen key bar above the keyboard (Esc · Tab · arrows · ⌃C/D/Z/R/L · Home/End/PgUp/PgDn · shell symbols, plus a sticky **Ctrl** modifier that turns the next typed letter into a control sequence), and a top toolbar that opens the host list and AI panel as slide-over sheets instead of cramped fixed columns. Desktop layout is unchanged. (#114)

## [0.17.1] — 2026-06-22

### Fixed
- Install the rustls crypto provider explicitly at startup, preventing a possible TLS-init panic when more than one provider (ring / aws-lc-rs) is present in the dependency tree. (#114)

### Internal
- Groundwork for iPad (iOS) and Android builds via Tauri 2 mobile — local-shell features are compiled out on mobile (SSH/SFTP/AI client); desktop is unaffected. (#114, #115)

## [0.17.0] — 2026-06-22

### Added
- Terminal deletion shortcuts: **Option/Alt + Delete** deletes the previous word (sends ESC+DEL → readline `backward-kill-word`), and **Cmd + Delete** clears the whole line (sends Ctrl-U). (#112)

## [0.16.3] — 2026-06-21

### Fixed
- Inline history autosuggestion no longer activates inside full-screen TUI apps (vim, Claude Code, less, …). Those use the alternate screen buffer, where line tracking and the **→ / End** accept now pause — so those keys reach the app instead of accepting a stale suggestion. Back at the shell prompt, →/End still accept the suggestion as before. (#110)

## [0.16.2] — 2026-06-19

### Fixed
- **Local shell: Backspace acted like Space, and Korean input piled up jamo** — the long-standing local-shell input bug (root cause of the #83/#88/#100 series, reported by several Mac users). The local PTY was started **without a `TERM`** variable: `portable-pty` doesn't set one, and when the app is launched from Finder/Dock the GUI process has no `TERM` to inherit. With `TERM` unset, zsh can't move the cursor left and redraws Backspace as spaces (so the Korean mirror's erase/rewind also turned into spaces). The local PTY now sets `TERM=xterm-256color` and `COLORTERM=truecolor` (SSH already sent a proper terminal type). This is why it always worked for the maintainer — their launch inherited a `TERM` — but broke for users who open the app from Finder. (#109)

## [0.16.1] — 2026-06-19

### Fixed
- Windows: the terminal cursor was drawn **above the text** at fractional display scaling (e.g. 150%). The xterm WebGL renderer rounds cell height to integer device pixels, so at a fractional `devicePixelRatio` the cursor and glyph layers misalign. WebGL is now used only at integer DPR; at fractional DPR the app falls back to the DOM renderer (cursor stays aligned with the text). Mac/Linux and Windows at 100%/200% are unaffected. (#108)

## [0.16.0] — 2026-06-18

### Added
- Inline autosuggestion now includes a small built-in **seed list** of useful commands, so they're suggested even before you've typed them (history still takes priority). First seed: `claude --dangerously-skip-permissions`. Accept with →/End as usual. (#107)
- Import/Export now includes **LLM backend configurations** (Settings → Import/Export), alongside SSH hosts/groups/tags. Backends are exported without their API key (keys stay in the keychain); after importing, re-enter the API key for any authenticated backend. The result message and secrets note reflect this. (#106)
- Host list keyboard navigation — **↑/↓** move the selection through the visible (filtered + grouped) hosts in on-screen order and scroll the row into view, **Home/End** jump to first/last, **Enter** opens the selected host in a new tab (same as double-click), and pressing **↓ in the search box** drops focus into the list. Mouse selection is unchanged; clicking a row also focuses the list so the arrow keys work right away. Scoped to the list (not a global handler), so it never interferes with terminal input. (#105)

## [0.15.0] — 2026-06-17

### Added
- The AI assistant now knows **which system is open**. When you ask with context attached, the focused session's OS / shell / user (and current directory) are probed silently and prepended to the request, so suggestions match the connected machine instead of guessing. On SSH this reuses the existing separate-channel exec (no trace in the interactive terminal); on a local tab it reads the host directly. The probe is a fixed read-only set (`uname`, `$SHELL`, `whoami`, distro name) — the model does not choose commands; system info is cached per session, cwd is read fresh. The system line is sent **independently of the "include active pane output" toggle** (knowing which machine is open shouldn't require attaching scrollback), and the attached-output line count is **configurable in Settings → General → AI context lines** (default 100, 1–2000). (Phase 1 of 2; phase 2 = an approval-gated tool-use loop.) (#103)

### Fixed
- Modal dialogs no longer close when you drag-select text in an input and release the mouse outside the panel. The overlay's click-to-close now fires only when the press *started* on the backdrop (tracked via mousedown), so text selection that ends outside the dialog no longer dismisses it — clicking the backdrop still closes it as before. Applied to the host registration form and Settings. (#104)

## [0.14.16] — 2026-06-17

### Changed
- Inline history autosuggestion is now accepted with **→ (Right Arrow) / End** instead of Tab — Tab was clashing with the shell's own file/dir/command completion (when a suggestion showed, Tab accepted it instead of completing). Now **Tab always goes to the shell** for completion, and →/End accept the suggestion (only at end of line, where the suggestion exists; arrow movement / Ctrl+→ / Shift+→ are unaffected). This is the fish / zsh-autosuggestions / Warp convention. The on-screen hint now reads `→ {suggestion}` (#102)

## [0.14.15] — 2026-06-16

### Changed
- Windows/Linux copy/paste keyboard shortcuts — previously copy required select → right-click → context menu. Now: **Ctrl+C** copies when text is selected and otherwise passes through as SIGINT (the Windows Terminal / VS Code convention, mirroring the existing macOS ⌘C); **Ctrl+V** pastes (via `term.paste`, honoring bracketed-paste mode); **Ctrl+Shift+C** always copies the selection; **Ctrl+Shift+V** pastes. macOS keeps ⌘C/⌘V unchanged (#101)

## [0.14.14] — 2026-06-16

### Fixed
- macOS Korean input on composition-capable Macs — three issues found by reproducing on a signed build (the unsigned build is 229-only and never hits this path), each diagnosed from live `input`/`kd`/sequence telemetry, not guessed (#100):
  - **Standalone jamo (ㅇ, ㅏ) wouldn't type** — only full syllables (가) appeared. The lone-compatibility-jamo drop in `onData` (a guard for the mirror path's composition leakage) was also eating legitimately-committed standalone jamo on a composition machine. It's now skipped on composition machines (native IME).
  - **The syllable being composed was hidden by the cursor** (typing 가나다 showed only 가). The `.composition-view` overlay that shows the in-progress syllable was hidden on all macOS (it was only meant to be hidden when the custom mirror draws the text instead). It's now shown on composition machines.
  - **Right-Cmd remapped as 한/영 duplicated the last Korean syllable** — toggling the input language *mid-composition* committed the syllable once during composition and again on `compositionend`. onData fired while composition was still in progress is now dropped (xterm normally suppresses those anyway), so each syllable is sent exactly once.

## [0.14.13] — 2026-06-15

### Fixed
- macOS: "Backspace behaving like Space" when deleting Korean — pressing Backspace left a blank and the cursor seemed to move forward instead of deleting. The 0.14.12 diagnostic proved Backspace sends the correct delete byte (`\x7f`); the real cause is that macOS inline predictive text commits the Space key as a **non-breaking space (U+00A0)** instead of a normal space (seen in the bytes sent: `라\xa0`). zsh's line editor doesn't treat U+00A0 as a normal cell, so its cursor column desyncs from the terminal's and Backspace's erase lands as a blank in the wrong place, leaving the characters on screen. Input is now normalized — a non-breaking space from the IME is sent to the shell as a regular space — on both the native and mirror paths. Covered by a new self-test scenario (typing `st6<U+00A0>ok` must reach the shell as `st6 ok`). Diagnosed from the live `input`/`kd` diagnostics, not guessed (#100)

## [0.14.12] — 2026-06-15

### Changed
- Internal (temporary diagnostic, #100): added to the macOS IME diag the last 30 byte-sequences actually sent to the PTY (escaped) and the last 30 special-key keydowns (key/keyCode/isComposing/imeActive). This pins down a report that **Backspace behaves like Space** while deleting Korean on the signed build — whether the wrong byte is sent (input logic) or the byte is correct and the WebGL renderer fails to clear the wide cell (renderer, same family as #83). It can only be measured on a signed build: the unsigned local build is a 229-only machine and never hits this composition path. Removed once #100 is resolved (#100)

## [0.14.11] — 2026-06-15

### Changed
- Build provenance marking — self-built/local binaries (e.g. the input-gate builds) now identify themselves separately from the official CI release, which previously was impossible since both reported the same version string. Official releases (built in CI from a `v*` tag) are unchanged; a local build now shows `· local` after the version in the host-panel footer and tags its GlitchTip diagnostics with `dist: local` (+ git short rev). This stops local gate runs from polluting the real-user diagnostics under the same release tag — the exact confusion hit while diagnosing #100 (#100)

## [0.14.10] — 2026-06-15

### Fixed
- macOS: Korean typing corrupted, and Backspace swallowed after switching English→Korean→English, on Macs that handle Korean through standard composition events (newer machines / the installed build) — the custom IME mirror, which exists for older 229-only WKWebViews, fought the native IME: the first keyCode-229 of each syllable briefly engaged the mirror before `compositionstart`, sending stray characters, and the engaged state lingered into English so a Backspace was held back waiting for a mirror event that never came. The app now detects a composition-capable Mac by a composition that commits actual Hangul (a signal a 229-only Mac never produces, and accent-popup/dictation never trip) and from then on always lets the native IME handle input, never engaging the mirror or touching the composing textarea. Diagnosed from the machine's live `wt.ime.local-diag` (`nCS:15, n229:19`), not guessed. The input self-test now also drives the real composition path and verifies deletion works after an EN↔KO switch (#100)

## [0.14.9] — 2026-06-12

### Fixed
- Reconnect (#96) follow-up, from a user screen recording (#99):
  - The "[disconnected — press Enter to reconnect]" / "[reconnecting…]" messages printed as literal `\r\n\x1b[33m…` text instead of colored lines — all 11 language strings were committed double-escaped.
  - Clicking after a reconnect typed garbage like `0;90;14M…` into the new shell — the dead session's program (tmux/TUI) had enabled mouse tracking and the terminal kept its modes across the re-spawn. Leaked DEC private modes (mouse tracking, bracketed paste, application cursor keys, alternate screen, hidden cursor) are now reset locally on re-spawn without clearing the screen.
  - Reconnecting landed in a bare shell instead of back in the pane's tmux session — only the host-level auto-attach was re-run. The pane's known tmux session now takes precedence and is re-attached with dead-client detach (#99)

## [0.14.8] — 2026-06-12

### Changed
- Internal (temporary diagnostic, #83): the v0.14.7 data from the affected newest-Mac finally **cleared the input path** — typing `df -h` sent exactly 6 chars to the PTY (no keyCode-229, no mirror, no suppression) yet the prompt still showed `ddf -hdff f -h`, so the artifacts are born after input: in the shell echo/xterm parsing or in the renderer. The macOS IME diag now also captures the decisive split: whether the WebGL renderer is actually active (+ context losses), the **buffer text** of the cursor line + 3 lines above at send time (artifacts present in the buffer → echo/parsing side; buffer clean → renderer side), and the last 10 PTY echo chunks (escaped, 160 chars each — **includes terminal content**). Removed once #83 is closed (#83)

## [0.14.7] — 2026-06-12

### Fixed
- macOS: paste being inserted again on the next keystroke — xterm's paste handler calls `stopPropagation` but not `preventDefault`, so WebKit's default action also wrote the clipboard text into the hidden textarea; the next keyCode-229 keydown engaged the IME mirror, which diffed against an empty baseline and re-sent the residue. The mirror now snapshots the textarea content as its baseline when it engages, and a paste listener clears the residue on the next tick. Covered by a new self-test scenario (paste → Korean typing must yield the pasted text exactly once) (#97)

## [0.14.6] — 2026-06-12

### Fixed
- Typing doing nothing after the screen was locked/asleep for a while, especially in SSH tabs — the TCP connection dies during sleep but the app had no keepalive, no dead-session detection, and no reconnect path, so keystrokes were silently dropped into a dead channel. Now: SSH keepalives (20s interval, 3 misses → dead within ~1 minute), a `session:closed` notification when a session's stream ends (SSH connection lost or local shell exited) showing "[disconnected — press Enter to reconnect]", and pressing Enter re-spawns the session in place — with tmux auto-attach configured, reconnecting drops you straight back into your tmux session (#96)

### Changed
- Internal: built-in input self-test harness (#95) — launching with a one-shot localStorage flag drives the real input paths (plain typing, Backspace, the macOS IME mirror with composition transitions and deletion) with synthetic events into a fresh local tab, and the shell's output files are asserted externally. Now part of the release checklist: Korean/English input is verified on every release. Inert without the flag (#95)

## [0.14.5] — 2026-06-11

### Fixed
- Windows file browser failing with "파일 이름, 디렉터리 이름 또는 볼륨 레이블 구문이 잘못되었습니다 (os error 123)" and showing the local path as `\?\C:\` — the local listing returned Rust `canonicalize`'s verbatim-prefixed path (which skips `/` normalization) and the UI joined local paths POSIX-style, so `..` collapsed to `/` and child paths became `\?\C:\/dir`. The verbatim prefix is now stripped and the local pane joins paths separator-aware (backslash, drive-root `C:\` floor); the remote SFTP pane keeps POSIX joins (#94)

## [0.14.4] — 2026-06-11

### Changed
- Internal (temporary diagnostic): on macOS the IME diag now also captures the last 14 mirror transitions (previous→current hidden-textarea content, **includes what was typed in the affected line**) — counters alone can't distinguish "the textarea's own composition is broken" (stray jamo + spaces being fed in) from a mirror bug, which is the leading suspicion for the newly reported Mac where deleting Hangul leaves 2-space gaps. Removed once #83 is closed (#83)

## [0.14.3] — 2026-06-11

### Fixed
- macOS: Korean input breaking permanently mid-session (until app restart) — the `nativeComposition` switch latched forever after a *single* composition event (e.g. press-and-hold accent popup, dictation), disabling the custom IME mirror that 229-only WKWebViews need for Hangul. The switch is now active only while a composition is actually in progress (confirmed on the maintainer's machine: Korean is pure keyCode-229 + mirror, no composition events — local diag `n229:33, mirror 36/31, nCS:0`) (#83)
- Windows: every confirm dialog (deleting hosts, SSH keys, groups/tags, remote files, LLM backends) silently failed — WebView2 routes `window.confirm` through the Tauri dialog plugin, whose `confirm` command wasn't granted in the capability file (`plugin:dialog|confirm not allowed by ACL`, captured by GlitchTip). Granted `dialog:allow-confirm/ask/message`; macOS was unaffected (#93)

## [0.14.2] — 2026-06-11

### Fixed
- Newest-macOS stray characters while typing English (`df -h` → `ddf -h…`) — second attempt, made robust against the root cause being unknown: the damage always comes from the custom IME mirror sending multi-backspace rewrite storms when macOS predictive features rewrite the hidden textarea (the v0.13.12 `writingsuggestions=false` attribute didn't stop it on the affected machine). The mirror now refuses to send rewrites that would erase 2+ characters of pure-ASCII content — a terminal wants raw keystrokes, so OS-driven rewrites are ignored while real typing (appends, single backspaces) and genuine CJK composition rewinds flow unchanged (#83)

### Changed
- Internal: re-added the lightweight macOS IME counters (structure only, no typed content) sent to GlitchTip on input idle, now including the suppressed-rewrite count, to verify the fix on the affected machine. To be removed once confirmed (#83)

## [0.14.1] — 2026-06-10

### Fixed
- Windows/Linux: app shortcuts (Ctrl+K palette, Ctrl+Tab, Ctrl+number, …) not working while the terminal had focus — xterm consumes Ctrl combos with stopPropagation, so the app's bubble-phase listener never saw them. The shortcut listener now runs in the capture phase on Windows/Linux (macOS unchanged) and stops propagation for keys it consumes, so e.g. Ctrl+K opens the palette instead of typing into the prompt (#92)

## [0.14.0] — 2026-06-10

### Added
- tmux auto-attach on SSH connect — a per-host "tmux auto-attach" field (session name); when set, connecting runs `tmux new-session -A -s <name>` so the connection always lands in a persistent tmux session (#89)
- tmux session picker — ⌘K → "tmux sessions" lists the tmux sessions of the focused terminal's machine (local or SSH, fetched without touching the visible shell) with window count and attached badge; click to attach/switch (works both inside and outside tmux), or create a new session from the same dialog (#89)
- Tab title sync — the terminal title (OSC 0/2; includes tmux window titles when `set-titles on`) is reflected in the tab label, falling back to the host/shell name when cleared; attaching to a tmux session (auto-attach or picker) immediately labels the tab `session · host` without requiring remote config (#89)
- Settings keyboard navigation — Esc closes the settings dialog and ←/→ switch between settings tabs (when focus is not in a text field) (#91)
- Default start directory for new terminals — a Terminal setting (with folder picker, `~` supported); new local tabs open there instead of home. A cwd saved by session restore still wins (#91)
- Session restore — on restart the previous tabs reopen: tab/split layout, local shells starting in their previous working directory (spawned with the tracked cwd — no visible `cd`), SSH tabs reconnecting, and panes that were attached to a known tmux session re-attaching to it (#90)

## [0.13.14] — 2026-06-10

### Fixed
- Input lines wrapping early at stale widths (most visible on Windows cmd.exe while typing Korean — the line broke after a few characters at inconsistent columns) — resizes that happen while the session is still spawning were dropped (`onResize` bails when `sessionId` isn't set yet), so the PTY/ConPTY kept the spawn-time size while xterm grew with the layout, and the shell wrapped its input echo at the old width. The current size is now synced once right after spawn completes (#88)

## [0.13.13] — 2026-06-10

### Fixed
- Windows/Linux: Korean composition was invisible while typing — the #75 CSS that hides xterm's `.composition-view` overlay (needed to avoid double display with the macOS mirror) applied on all platforms, but with the native IME path (v0.13.11) the in-progress syllable is shown *only* in that overlay, so hiding it left nothing on screen while composing. The hide is now scoped to macOS (`plat-mac` body class); Windows/Linux show the composition preview at the cursor (#88)
- Windows/Linux: standalone Korean jamo (ㄱ, ㅏ, …) committed by the native IME were silently dropped — the onData filter that discards stray compatibility jamo (a macOS-mirror leakage guard) now applies only on macOS (#88)

## [0.13.12] — 2026-06-10

### Fixed
- Newest-macOS prompt showing duplicated/ghost characters while typing (e.g. `df -h` → `ddf -hdff f -h`, command still executes correctly) — the real root cause, finally pinned by the v0.13.5 GlitchTip trace from the affected machine: macOS inline predictive text ("writing suggestions") routes even English keystrokes through IME processing (keyCode 229, **no** composition events), engaging the custom IME mirror; predictive text then rewrites the hidden textarea, so the mirror's diff sends a backspace+resend storm (15 chars + 10 backspaces for 5 keystrokes) whose interleaving with oh-my-zsh's per-keystroke line redraw leaves real stray characters in the buffer (which is why the v0.13.6 WebGL renderer change didn't help — net input was correct, so commands ran fine). Fixed by disabling inline predictive text on xterm's input textarea via the WebKit `writingsuggestions="false"` attribute (xterm only disables autocorrect/autocapitalize/spellcheck); English now takes the plain input path and the mirror only ever sees real IME composition (#83)

## [0.13.11] — 2026-06-09

### Fixed
- Windows/Linux Korean (and CJK) input only accepting the first syllable then freezing — the custom IME mirror (built for old macOS WKWebView) was being applied on Windows/Linux too and got stuck after the first composed syllable, blocking all further input (the root cause behind #84/#88, confirmed by a screen recording: "아" went in, then nothing). xterm.js handles CJK IME natively on Windows/Linux, so the mirror is now macOS-only; Windows/Linux use xterm's native IME directly. The temporary IME diagnostics are removed (#88)

## [0.13.10] — 2026-06-09

### Changed
- Internal only (no user-facing change): extended the Windows IME diagnostic (#88) with document-level keydown capture + textarea focus tracking. The v0.13.9 trace showed no keydown/composition reaching the terminal at all — only a focus-out signal — so this build records every keydown at the document level (key/keyCode/isComposing/target/activeElement) and textarea focusin/focusout, to see whether the Hangul key reaches the page and which element holds focus. To be removed once the cause is identified (#88)

## [0.13.9] — 2026-06-09

### Changed
- Internal only (no user-facing change): added temporary, Windows/Linux-only IME diagnostic instrumentation (#88) — since the Windows Hangul-stuck bug isn't reproducible on the maintainer's machine, the actual event sequence (keydown / composition / input with their values and the mirror state transitions) is collected and sent once to GlitchTip on input idle. To be removed once the cause is identified (#88)

## [0.13.8] — 2026-06-09

### Fixed
- Windows: Korean input dying after switching the IME to Hangul, and staying dead even after switching back to English — the custom IME mirror set `imeActive` on `keyCode 229` but nothing turned it off on Windows (the off-switch was a macOS-only `compositionstart` listener), so once a composition started it stuck on and swallowed every subsequent keystroke. On Windows/Linux the mirror is now driven by the composition lifecycle (`compositionstart` on, `compositionend` flush + reset); macOS paths are unchanged (#88)

## [0.13.7] — 2026-06-09

### Fixed
- Switching tabs by keyboard (Ctrl+Tab / Ctrl+Shift+Tab / Ctrl+number) activated the tab but didn't focus the terminal, so you had to click the terminal before typing. The active tab's focused pane now receives keyboard focus on switch — type immediately, no click needed (#87)

## [0.13.6] — 2026-06-09

### Fixed
- Character duplication / ghosting at the shell prompt on the newest macOS (visible e.g. with oh-my-zsh syntax-highlighting, where each keystroke redraws the line) — the cause is xterm's DOM renderer not clearing previous glyphs on the newest WKWebView, not the PTY (the bytes sent to the shell are correct). The terminal now renders with the WebGL renderer, which repaints the whole viewport and leaves no stale glyphs; it transparently falls back to the DOM renderer where WebGL is unavailable (#83)

### Removed
- The temporary macOS IME diagnostic instrumentation (#83) is removed now that the duplication is identified as a renderer issue and fixed (#83)

## [0.13.5] — 2026-06-09

### Changed
- Internal only (no user-facing change): the temporary macOS IME diagnostic (#83) now sends on an input-idle debounce instead of on Enter — on the affected machine the Enter keydown is consumed by the IME (`e.key` is not `Enter`), so the previous trigger missed. To be removed once the IME duplication is diagnosed (#83)

## [0.13.4] — 2026-06-09

### Changed
- Internal only (no user-facing change): fixed delivery of the temporary macOS IME diagnostic (#83) — the trace was sent from a path that's skipped while the IME mirror is active, so it never reached telemetry on the affected machine; it now sends from the key handler on Enter. To be removed once the IME duplication is diagnosed (#83)

## [0.13.3] — 2026-06-09

### Fixed
- Terminal garbled/ghosting after shrinking the window very small then enlarging it — FitAddon was shrinking the terminal to ~2 columns, so the shell re-wrapped its prompt and those narrow lines stayed as ghosting. The terminal is now clamped to a minimum width (20 cols) and its container clips overflow, so it never shrinks to a degenerate width or overlaps the AI panel (#86)

## [0.13.2] — 2026-06-09

### Fixed
- Terminal output freezing after running any command — a v0.13.0 regression where `@xterm/xterm` 6.0.0 (re-resolved during the #82 dependency install) enforces proposed-API gating, so the OSC 133 command-badge code (`registerDecoration`/`registerMarker`) threw inside the parser and broke xterm's write loop, swallowing all subsequent output (input still worked, so it looked like a freeze). Added `allowProposedApi: true` and wrapped the OSC 133 handler in try/catch so a badge error can never freeze the terminal again (#85)

### Removed
- The per-command status badge (`✓`/`✗` + duration) is no longer shown — it cluttered every prompt line. Command jump (⌘↑/↓) and long-command completion notifications are unchanged (#85)

## [0.13.1] — 2026-06-09

### Fixed
- Korean (Hangul) input completely broken on Windows — a regression from the v0.13.0 IME fix (#83): the native-composition bypass (meant for the newest macOS WKWebView) also triggered on Windows WebView2, which always fires composition events, disabling the custom IME mirror that Windows relies on. The bypass is now gated to macOS only; Windows/Linux keep the mirror (#84)

## [0.13.0] — 2026-06-08

### Added
- Error & crash tracking via self-hosted GlitchTip (Sentry-compatible) — the Rust backend (panics) and the React frontend (render errors) report runtime errors automatically, distinguished by a `component` tag within a single project. The DSN is embedded (public ingest key) and can be overridden or disabled via `WOWTERMINAL_GLITCHTIP_DSN` / `VITE_GLITCHTIP_DSN` (#82)
- Non-invasive remote current-folder detection for SSH — drag-and-drop upload and the file browser now open at the remote shell's current directory without injecting anything or leaving a screen artifact. On demand, a separate exec channel reads the interactive shell's cwd via `/proc` (the shell and exec channel share the same connection sshd as a common ancestor). Linux remotes only; falls back to an OSC 7 rc-hook or the remote home elsewhere (#83)

### Fixed
- Input characters duplicated in the local shell on the newest macOS (e.g. `df -h` → `dddff f -h`) — the custom IME mirror (built for old WKWebView) conflicted with the newest WKWebView's native composition events; it now auto-detects native composition and bypasses the mirror, letting xterm handle IME natively (#83)
- SSH connect wiping the first screen (banner disappearing, leaving the prompt + blank lines) — removed the remote OSC 7 cwd auto-injection whose trailing Ctrl-L cleared the whole screen (#83)

## [0.12.0] — 2026-06-05

### Added
- Panel toggle shortcuts — open/close the host panel (⌘B) and the AI panel (⌘J) via shortcuts (rebindable in settings) (#81)
- Drag-and-drop file upload onto the terminal — into the terminal's current folder (local shell = copy, SSH = SFTP upload to the remote current folder). The current folder is tracked via shell-integration OSC 7, and SSH auto-injects a cwd hook into the remote shell on connect (the screen is cleaned up with Ctrl-L). The result is reported via a desktop notification (#81)

### Fixed
- Commands installed via Homebrew/pyenv/jenv etc. failing with "command not found" in the local shell — the shell was spawned non-login so `~/.zprofile` (PATH setup such as brew shellenv) wasn't read; switched to a login shell (`-l`). For bash, the login profile is sourced directly in the rcfile (#80)

## [0.11.1] — 2026-06-05

### Fixed
- Terminal stuck at a small size when started in a small window and not growing when the window is enlarged — defer the ResizeObserver callback's fit via requestAnimationFrame (prevents the loop from dropping notifications), plus add a window resize listener and refit shortly after mount (#79)
- Windows auto-update loop — latest.json's windows-x86_64 pointed to the MSI, which can't do an in-place upgrade over an NSIS install. Made the updater fetch NSIS (-setup.exe) (fixed the published latest.json + added a workflow finalize step) (#78)

### Changed
- Settings terminal font — relabeled to "Font / Font size" and changed the direct CSS-stack input into a monospace preset dropdown (Menlo, SF Mono, JetBrains Mono, D2Coding, etc.) (#77)

## [0.11.0] — 2026-06-04

### Added
- Remote port forwarding (-R) — from the ⌘K "Port forwarding", forward connections arriving on the server's bind port to a client-side target. Completes the -L/-R/-D set (#73)

### Fixed
- The port field in the add/edit host screen reverting to 22 when cleared, preventing a new value — allow empty while editing (default 22 on save, clamp the range) (#74)
- Composing Korean syllables shown twice (e.g., 차 → 차차) — hide the xterm composition-preview overlay to remove duplication with the mirror display (#75)
- Unified the app launch icon + in-app logo (splash/onboarding/settings) · browser favicon · window title to the new blue "WT" logo/brand (#76)

## [0.10.0] — 2026-06-04

### Added
- UI font selection option in settings — choose the UI font of the host list, AI panel, etc. from presets (separate from the terminal font) (#54)
- Long-running command completion notification — a desktop notification + tab badge when a command ≥ 8s finishes in a background tab (OSC 133 based) (#55)
- Shell integration (OSC 133) for local bash too → exit-code/duration badges per command in bash as well (#56)
- Command palette (⌘K) — fuzzy-search hosts/new tab/settings/recent commands and run instantly (#57)
- Input broadcast — title-bar 📡 toggle. When on, input in one pane goes to all panes simultaneously (fleet operations). Shown in red when on (#59)
- Command snippets — save frequently used commands in the settings "Snippets" tab, run them from the ⌘K command palette (#58)
- Terminal color themes — Dracula, Nord, Solarized Dark, Monokai (full 16-color ANSI palettes). Choose from Settings → Terminal → Theme (#66)
- Session logging — when enabled in settings, accumulate terminal output (ANSI stripped) into per-session files in the log folder (both local and SSH) (#67)
- Session dashboard — open from the title-bar 📊 or ⌘K. View all tabs/panes' source/status/command count/last command in a table and jump by clicking a row (#68)
- Quick edit of remote files — double-click a text file in the SFTP browser to open an editor and save directly with ⌘S/💾 (both remote and local) (#69)
- Port forwarding — create/stop local (-L) and dynamic (-D SOCKS5) tunnels from the ⌘K "Port forwarding". Shows the active tunnel list (remote -R is a follow-up) (#70)
- Jump host (ProxyJump) — set a "jump host" in host editing to connect over a bastion. Jump auth via ssh-agent/keychain (#71)

### Changed
- Replaced the title-bar dashboard/broadcast emoji (📊/📡) with stroke SVG icons matching the settings gear (#72)
- macOS builds are code-signed with Developer ID + notarized — removes the "damaged" Gatekeeper warning on download

## [0.9.0] — 2026-06-04

### Added
- Terminal scrollback search (⌘F) — next/previous navigation and highlighting in a search box (#48)
- Click URLs in terminal output to open them in the default browser (#48)
- AI quick actions — "Fix error / Explain output / Next step" buttons auto-attach the current terminal output to ask the AI; commands in the answer run directly as cards (#49)
- ~/.ssh/config import — register hosts from the local SSH config in one go from the settings import tab (auth defaults to ssh-agent, editable) (#50)
- Shell integration (OSC 133) — exit-code (✓/✗)/duration badges per command in local zsh (command block step 1) (#51)
- Command block UI — command jump (⌘↑/↓), copy block output by clicking the badge, ask the AI about that block (command+output) via the ✨ button (#52)

## [0.8.0] — 2026-06-02

### Added
- When choosing Ollama (or an OpenAI-compatible local server) in LLM settings, show locally installed models in the model dropdown — `/models` lookup + refresh button (#46)

### Changed
- Removed the wireframe screen ID (S-048) from the AI panel and replaced the "auto context attach is a follow-up" notice with wording matching the actual behavior (11 languages) (#45)
- The model dropdown/icon buttons in the AI panel header were too small to read — enlarged the text/icons. Replaced the faint ⚙ glyph of the LLM settings button with a crisp SVG gear icon (#47)
- Expanded the terminal output attached on "include active pane output as context" from 60 to 100 lines

## [0.7.0] — 2026-06-02

### Added
- Terminal right-click context menu — copy/paste/select all/clear (11 languages) (#43)

### Fixed
- The Tab key in the terminal sometimes moving focus to the AI panel — fixed a bug where accepting an inline suggestion didn't `preventDefault`, so the browser's default focus move occurred. Tab now always blocks focus move and only handles the shell/suggestion (#42)
- Text being selected when dragging in the host list (left panel) — applied `user-select: none` (#44)
- The tab/terminal right-click menu not closing on a terminal-area click — changed outside-click detection to the capture phase (handled before xterm intercepts mousedown) (#44)

## [0.6.0] — 2026-06-02

### Added
- Export/import settings backup (hosts/groups/tags) as a **JSON file** — supports save/open native dialogs (the existing clipboard-text method is also kept). Secrets are excluded; host addresses/usernames are included, so a notice about cloud-sync locations was added (#41)

### Fixed
- Another session's output (a shell running in another tab) leaking and printing a wrong prompt at the top when connecting SSH in a new tab — fixed a bug where the global output event filter passed all output before sessionId was set (#39)
- When multiple tabs were attached to the same remote tmux session, a background (hidden) tab fitting to size 0 shrank the tmux width to ~10 columns — guarded to fit only when the container has a real size (#40)

## [0.5.0] — 2026-06-01

### Added
- Copy selected terminal text: copy to the system clipboard via ⌘C and the Edit menu / right-click Copy (#36)
- OSC 52 clipboard support: copying in tmux (`set-clipboard on`)/vim etc. reflects to the system clipboard. For security, only writing is allowed; read requests are ignored (#36)
- Replaced the AI panel icon with a gradient sparkle SVG (replacing the 🤖 emoji) (#38)

### Fixed
- Root-caused the leftover prompt at the top on SSH connect — removed the runtime injection of the OSC 7 cwd hook. (The receiver handler is kept, so adding one hook line to the remote `~/.bashrc` enables cwd sync) (#37)
- Mouse clicks printing coordinate text in the normal shell after exiting an alt-screen TUI (tmux/vim/Claude Code etc.) — auto-disable mouse tracking modes on returning to the normal screen (#37)

## [0.4.0] — 2026-06-01

### Added
- Alt-screen (less/man/vim, etc.) mouse-wheel scroll — convert the wheel to up/down arrows. Provides a settings toggle (#35)

### Fixed
- Korean double-consonant (있/았/껐, etc.) IME input breaking and being undeletable — fixed a bug where a modifier key (Shift, etc.) during composition reset the IME mirror (#34)
- Fixed the leftover where the prompt was printed twice on SSH connect (#34)

## [0.3.0] — 2026-06-01

### Added
- Customizable keyboard shortcuts (#32)
- Cross-window drag-merge and dragging a tab outside the window to create a new window (#33)

## [0.2.0] — 2026-05-29

### Added
- LLM response streaming (SSE + Tauri Channel) (#29)
- SFTP image/local preview, double-click preview, the file browser starting at the terminal cwd (#30)
- Scrollback preservation on session handover (output ring buffer) (#31)
- Machine-key-based encrypted-file secret store (removes the OS Keychain prompt)

### Fixed
- WKWebView (macOS) Korean/CJK IME input fix
- Sync the displayed version with `getVersion()` (removed hardcoding)

## [0.1.1] — 2026-05-29

### Changed
- First enablement of in-app auto-update (tauri-plugin-updater) — settled the updater signing/latest.json pipeline

## [0.1.0] — 2026-05-28

### Added
- First implementation of the planning doc's 71 wireframes: onboarding/splash, multi-tab/split/multi-window, SSH host·key management, dual-pane SFTP file browser (transfer queue/progress/preview/permissions/search), LLM/AI (backend·chat·context·command cards·history), command history·Ctrl-R, settings, 11-language i18n
- SSH manager (russh), known_hosts TOFU verification, host-key mismatch/first-contact confirmation modals
- PTY core (portable-pty) + xterm.js terminal
- AI backend (OpenAI-compatible adapter + registry)
- Secret store (keyring + Argon2id/AES-256-GCM file fallback)

---

[Unreleased]: https://github.com/cuter74-dev/wowTerminal/compare/v0.23.0...HEAD
[0.23.0]: https://github.com/cuter74-dev/wowTerminal/compare/v0.22.4...v0.23.0
[0.22.4]: https://github.com/cuter74-dev/wowTerminal/compare/v0.22.3...v0.22.4
[0.22.3]: https://github.com/cuter74-dev/wowTerminal/compare/v0.22.2...v0.22.3
[0.22.2]: https://github.com/cuter74-dev/wowTerminal/compare/v0.22.1...v0.22.2
[0.22.1]: https://github.com/cuter74-dev/wowTerminal/compare/v0.22.0...v0.22.1
[0.22.0]: https://github.com/cuter74-dev/wowTerminal/compare/v0.21.11...v0.22.0
[0.21.11]: https://github.com/cuter74-dev/wowTerminal/compare/v0.21.10...v0.21.11
[0.21.10]: https://github.com/cuter74-dev/wowTerminal/compare/v0.21.9...v0.21.10
[0.21.9]: https://github.com/cuter74-dev/wowTerminal/compare/v0.21.8...v0.21.9
[0.21.8]: https://github.com/cuter74-dev/wowTerminal/compare/v0.21.7...v0.21.8
[0.21.7]: https://github.com/cuter74-dev/wowTerminal/compare/v0.21.6...v0.21.7
[0.21.6]: https://github.com/cuter74-dev/wowTerminal/compare/v0.21.5...v0.21.6
[0.21.5]: https://github.com/cuter74-dev/wowTerminal/compare/v0.21.4...v0.21.5
[0.21.4]: https://github.com/cuter74-dev/wowTerminal/compare/v0.21.3...v0.21.4
[0.21.3]: https://github.com/cuter74-dev/wowTerminal/compare/v0.21.2...v0.21.3
[0.21.2]: https://github.com/cuter74-dev/wowTerminal/compare/v0.21.1...v0.21.2
[0.21.1]: https://github.com/cuter74-dev/wowTerminal/compare/v0.21.0...v0.21.1
[0.21.0]: https://github.com/cuter74-dev/wowTerminal/compare/v0.20.19...v0.21.0
[0.20.19]: https://github.com/cuter74-dev/wowTerminal/compare/v0.20.18...v0.20.19
[0.20.18]: https://github.com/cuter74-dev/wowTerminal/compare/v0.20.17...v0.20.18
[0.20.17]: https://github.com/cuter74-dev/wowTerminal/compare/v0.20.16...v0.20.17
[0.20.16]: https://github.com/cuter74-dev/wowTerminal/compare/v0.20.15...v0.20.16
[0.20.15]: https://github.com/cuter74-dev/wowTerminal/compare/v0.20.14...v0.20.15
[0.20.14]: https://github.com/cuter74-dev/wowTerminal/compare/v0.20.13...v0.20.14
[0.20.13]: https://github.com/cuter74-dev/wowTerminal/compare/v0.20.12...v0.20.13
[0.20.12]: https://github.com/cuter74-dev/wowTerminal/compare/v0.20.11...v0.20.12
[0.20.11]: https://github.com/cuter74-dev/wowTerminal/compare/v0.20.10...v0.20.11
[0.20.10]: https://github.com/cuter74-dev/wowTerminal/compare/v0.20.9...v0.20.10
[0.20.9]: https://github.com/cuter74-dev/wowTerminal/compare/v0.20.8...v0.20.9
[0.20.8]: https://github.com/cuter74-dev/wowTerminal/compare/v0.20.7...v0.20.8
[0.20.7]: https://github.com/cuter74-dev/wowTerminal/compare/v0.20.6...v0.20.7
[0.20.6]: https://github.com/cuter74-dev/wowTerminal/compare/v0.20.5...v0.20.6
[0.20.5]: https://github.com/cuter74-dev/wowTerminal/compare/v0.20.4...v0.20.5
[0.20.4]: https://github.com/cuter74-dev/wowTerminal/compare/v0.20.3...v0.20.4
[0.20.3]: https://github.com/cuter74-dev/wowTerminal/compare/v0.20.2...v0.20.3
[0.20.2]: https://github.com/cuter74-dev/wowTerminal/compare/v0.20.1...v0.20.2
[0.20.1]: https://github.com/cuter74-dev/wowTerminal/compare/v0.20.0...v0.20.1
[0.20.0]: https://github.com/cuter74-dev/wowTerminal/compare/v0.19.2...v0.20.0
[0.19.2]: https://github.com/cuter74-dev/wowTerminal/compare/v0.19.1...v0.19.2
[0.19.1]: https://github.com/cuter74-dev/wowTerminal/compare/v0.19.0...v0.19.1
[0.19.0]: https://github.com/cuter74-dev/wowTerminal/compare/v0.18.1...v0.19.0
[0.18.1]: https://github.com/cuter74-dev/wowTerminal/compare/v0.18.0...v0.18.1
[0.18.0]: https://github.com/cuter74-dev/wowTerminal/compare/v0.17.1...v0.18.0
[0.17.1]: https://github.com/cuter74-dev/wowTerminal/compare/v0.17.0...v0.17.1
[0.17.0]: https://github.com/cuter74-dev/wowTerminal/compare/v0.16.3...v0.17.0
[0.16.3]: https://github.com/cuter74-dev/wowTerminal/compare/v0.16.2...v0.16.3
[0.16.2]: https://github.com/cuter74-dev/wowTerminal/compare/v0.16.1...v0.16.2
[0.16.1]: https://github.com/cuter74-dev/wowTerminal/compare/v0.16.0...v0.16.1
[0.16.0]: https://github.com/cuter74-dev/wowTerminal/compare/v0.15.0...v0.16.0
[0.15.0]: https://github.com/cuter74-dev/wowTerminal/compare/v0.14.16...v0.15.0
[0.14.16]: https://github.com/cuter74-dev/wowTerminal/compare/v0.14.15...v0.14.16
[0.14.15]: https://github.com/cuter74-dev/wowTerminal/compare/v0.14.14...v0.14.15
[0.14.14]: https://github.com/cuter74-dev/wowTerminal/compare/v0.14.13...v0.14.14
[0.14.13]: https://github.com/cuter74-dev/wowTerminal/compare/v0.14.12...v0.14.13
[0.14.12]: https://github.com/cuter74-dev/wowTerminal/compare/v0.14.11...v0.14.12
[0.14.11]: https://github.com/cuter74-dev/wowTerminal/compare/v0.14.10...v0.14.11
[0.14.10]: https://github.com/cuter74-dev/wowTerminal/compare/v0.14.9...v0.14.10
[0.14.9]: https://github.com/cuter74-dev/wowTerminal/compare/v0.14.8...v0.14.9
[0.14.8]: https://github.com/cuter74-dev/wowTerminal/compare/v0.14.7...v0.14.8
[0.14.7]: https://github.com/cuter74-dev/wowTerminal/compare/v0.14.6...v0.14.7
[0.14.6]: https://github.com/cuter74-dev/wowTerminal/compare/v0.14.5...v0.14.6
[0.14.5]: https://github.com/cuter74-dev/wowTerminal/compare/v0.14.4...v0.14.5
[0.14.4]: https://github.com/cuter74-dev/wowTerminal/compare/v0.14.3...v0.14.4
[0.14.3]: https://github.com/cuter74-dev/wowTerminal/compare/v0.14.2...v0.14.3
[0.14.2]: https://github.com/cuter74-dev/wowTerminal/compare/v0.14.1...v0.14.2
[0.14.1]: https://github.com/cuter74-dev/wowTerminal/compare/v0.14.0...v0.14.1
[0.14.0]: https://github.com/cuter74-dev/wowTerminal/compare/v0.13.14...v0.14.0
[0.13.14]: https://github.com/cuter74-dev/wowTerminal/compare/v0.13.13...v0.13.14
[0.13.13]: https://github.com/cuter74-dev/wowTerminal/compare/v0.13.12...v0.13.13
[0.13.12]: https://github.com/cuter74-dev/wowTerminal/compare/v0.13.11...v0.13.12
[0.13.11]: https://github.com/cuter74-dev/wowTerminal/compare/v0.13.10...v0.13.11
[0.13.10]: https://github.com/cuter74-dev/wowTerminal/compare/v0.13.9...v0.13.10
[0.13.9]: https://github.com/cuter74-dev/wowTerminal/compare/v0.13.8...v0.13.9
[0.13.8]: https://github.com/cuter74-dev/wowTerminal/compare/v0.13.7...v0.13.8
[0.13.7]: https://github.com/cuter74-dev/wowTerminal/compare/v0.13.6...v0.13.7
[0.13.6]: https://github.com/cuter74-dev/wowTerminal/compare/v0.13.5...v0.13.6
[0.13.5]: https://github.com/cuter74-dev/wowTerminal/compare/v0.13.4...v0.13.5
[0.13.4]: https://github.com/cuter74-dev/wowTerminal/compare/v0.13.3...v0.13.4
[0.13.3]: https://github.com/cuter74-dev/wowTerminal/compare/v0.13.2...v0.13.3
[0.13.2]: https://github.com/cuter74-dev/wowTerminal/compare/v0.13.1...v0.13.2
[0.13.1]: https://github.com/cuter74-dev/wowTerminal/compare/v0.13.0...v0.13.1
[0.13.0]: https://github.com/cuter74-dev/wowTerminal/compare/v0.12.0...v0.13.0
[0.12.0]: https://github.com/cuter74-dev/wowTerminal/compare/v0.11.1...v0.12.0
[0.11.1]: https://github.com/cuter74-dev/wowTerminal/compare/v0.11.0...v0.11.1
[0.11.0]: https://github.com/cuter74-dev/wowTerminal/compare/v0.10.0...v0.11.0
[0.10.0]: https://github.com/cuter74-dev/wowTerminal/compare/v0.9.0...v0.10.0
[0.9.0]: https://github.com/cuter74-dev/wowTerminal/releases/tag/v0.9.0
[0.8.0]: https://github.com/cuter74-dev/wowTerminal/releases/tag/v0.8.0
[0.7.0]: https://github.com/cuter74-dev/wowTerminal/releases/tag/v0.7.0
[0.6.0]: https://github.com/cuter74-dev/wowTerminal/releases/tag/v0.6.0
[0.5.0]: https://github.com/cuter74-dev/wowTerminal/releases/tag/v0.5.0
[0.4.0]: https://github.com/cuter74-dev/wowTerminal/releases/tag/v0.4.0
[0.3.0]: https://github.com/cuter74-dev/wowTerminal/releases/tag/v0.3.0
[0.2.0]: https://github.com/cuter74-dev/wowTerminal/releases/tag/v0.2.0
[0.1.1]: https://github.com/cuter74-dev/wowTerminal/releases/tag/v0.1.1
[0.1.0]: https://github.com/cuter74-dev/wowTerminal/releases/tag/v0.1.0
