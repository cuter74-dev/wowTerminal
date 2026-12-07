# Agent Conductor Design (#203)

## Goal
The Agents list (#187) already shows every Claude Code, Codex and Gemini CLI running in a tab, with
its state (waiting for you, finished, working, idle). The conductor turns that list from something
you watch into something you act from: answer, instruct and launch agents without switching tabs,
including agents that run in tmux sessions on a server with no tab attached.

## Stages
1. **Conductor (#203, done)**: answer menus, send instructions (one or many agents), see agents in
   server tmux sessions, launch agents into new tabs.
2. **Task queue and chaining (planned, needs a go-ahead)**: queue instructions per agent and send the
   next one when it becomes idle. Chain agents, for example "when A finishes, ask B to review A's
   result".
3. **AI director (planned, last)**: an LLM reads all agents' screens and decides what to send. This
   needs tool calling in `src-tauri/src/ai/`, which today is chat only. Letting an LLM approve
   permission prompts is risky, so approvals would stay with the user.

## How stage 1 works

### Reading an agent
- **State.** It is read from the visible screen with the same rules everywhere (`src/aiActivity.ts`):
  tabs read their xterm buffer, and server panes read `tmux capture-pane -p`.
- **Menus and previews.** These come from `src/agentMenu.ts`, but only for screens already judged
  "waiting", so an ordinary numbered list in program output is never read as a menu.
  - Claude Code: numbered options (long ones wrap onto indented lines), and the unnumbered folder
    trust prompt.
  - Codex: `› 1. …` options.
  - Gemini CLI: options inside a `│ … │` box.

### Keys (checked against real Claude Code 2.1 and Codex in an isolated tmux)
- A numbered option is selected by its digit alone (no Enter).
- An unnumbered option is reached with Up/Down and confirmed with Enter. Keys are sent one at a time,
  about 90 ms apart.
- An instruction is pasted (bracketed paste when the program enabled it, so newlines stay in the
  prompt), then Enter is sent separately after 250 ms. Without bracketed paste, newlines are folded
  into spaces.
- Agents waiting on a menu are skipped when sending an instruction, because typed text would be
  read as menu keys.

### Server tmux panes
- **Backend.** `agent_host_scan`, `agent_host_send` and `agent_host_focus`
  (`src-tauri/src/ssh/agents.rs`, `ssh/commands.rs`) run fixed scripts on the in-process side
  connection that the file browser also uses (`SftpManager::exec`). They never go through the
  session daemon, so they work with an older daemon that is still running (the daemon protocol is
  append-only and is not changed).
  - Pane ids must be `%N`. Keys come from a whitelist (1–9, Up, Down, Enter, Escape).
  - Text arrives on the exec channel's stdin and goes through `tmux load-buffer` and
    `paste-buffer -p`, so it never appears on a command line.
  - A failed exec re-checks the connection (`connect` drops a dead one) and retries once.
- **Frontend** (`src/serverAgents.ts`, `App.tsx`).
  - Only hosts that have an SSH tab in the main desktop window are scanned.
  - Scans run every 5 s while the Agents list is shown, 15 s otherwise, and 30 s when the window is
    hidden.
  - Moving down ("finished", "gone") is only accepted on two scans in a row. Moving up (working,
    waiting) is accepted at once.
  - A host's first scan is quiet. After that, a server agent that starts waiting or finishes raises
    a desktop notification.
  - A pane that a tab is showing (the active pane of a session that tab is attached to) is hidden,
    because the tab row already covers it.
  - Hosts reached through a jump host, or that need a password that isn't saved, are listed as not
    readable.
  - Failures back off for 1, 5, then 15 minutes, so a host with a wrong password is not retried
    over and over.
  - Users can turn this off at the bottom of the list (`wowterminal.agents.scanServers`).

### Launching (`src/agentLaunch.ts`, `components/AgentLaunchModal.tsx`)
- **One task, one tab.** A task has a place (this computer or a saved host), a folder, an agent, a
  command and an optional first instruction.
- **The line.** `cd <folder> && [git worktree add -b wt/<name> <folder>-<name> && cd …] &&
  <agent> '<instruction>'`. The agent only starts if `cd` succeeds. Gemini CLI takes the
  instruction with `-i`.
- **On a server.** The line runs through `sh -c` so the login shell type doesn't matter. The
  script:
  1. picks a free tmux session name (folder name, then `-2`, `-3` and so on, also avoiding names
     seen in the last scan);
  2. creates the session;
  3. types the line into the session's interactive shell, so the rc files have set `PATH` (same as
     the host startup command, #191);
  4. attaches.

  It never types into an existing session. The tab remembers the session (#202).
- **Locally.** The line is typed into the new tab's shell. Local launch is not offered on Windows,
  because the quoting is POSIX.

## Tests
- `src/agentMenu.test.ts`: menus, previews and keys on the recorded agent screens in
  `src/test/fixtures/agents/`.
- `src/serverAgents.test.ts`: the merge rules.
- `src/agentLaunch.test.ts`: names, paths, and the launch script run through a real `sh` with a fake
  `tmux`.
- `src/agentPanel.test.tsx`: the panel UI.
- `src/agentConductor.test.tsx`: the real App, covering dedupe, answer, instruct, notification,
  attach, and server and local launch.
- `src-tauri/src/ssh/agents.rs`: parsing, script building, and the scan script run against a real
  tmux on its own socket and `TMUX_TMPDIR`.
