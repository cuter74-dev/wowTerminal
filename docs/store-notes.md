# Store release notes

The "what's new" text sent to Google Play (en-US, ko-KR) and the App Store (en-US) for each
version (#194). Keep it short, plain `-` lists only (the App Store rejects `•` and quotes with 409
`INVALID_CHARACTERS`), and only list what applies to mobile — desktop-only changes (session
daemon, detached windows, local tabs) don't go here. Full change history: `CHANGELOG.md`.

| App version | Play versionCode | App Store version (build) |
|---|---|---|
| 0.23.0 | 23000 | 1.0.26 (0.23.0.23000) |
| 0.22.4 | 22004 | 1.0.25 (0.22.4.22004) |
| 0.22.3 | 22003 | 1.0.24 (0.22.3.22003) |
| 0.22.2 | 22002 | 1.0.23 (0.22.2.22002) |
| 0.22.1 | 22001 | 1.0.22 (0.22.1.22001) |
| 0.22.0 | 22000 | 1.0.21 |

## 0.23.0 — 2026-12-11

**en-US (Play, App Store)**
```
- SSH tabs remember the tmux session you are in, however you got there: attaching by hand, using an alias, or switching sessions inside tmux. Press Enter to reconnect after a dropped connection and the tab goes back into that session.
```

**ko-KR (Play)**
```
- SSH 탭이 지금 들어가 있는 tmux 세션을 기억합니다. 직접 붙었거나, 별칭을 썼거나, tmux 안에서 세션을 바꿨어도 연결이 끊긴 뒤 Enter로 다시 연결하면 그 세션으로 돌아갑니다.
```

## 0.22.4 — 2026-12-03

**en-US (Play, App Store)**
```
- Use Claude, GPT or Gemini in the AI assistant with your own API key, paid as you go. Pick OpenAI, Anthropic or Google Gemini when adding a backend.
- tmux and other full-screen programs over SSH now fill the whole terminal when the app starts, reconnects or the screen size changes.
```

**ko-KR (Play)**
```
- AI 어시스턴트에서 내 API 키로 Claude, GPT, Gemini를 쓴 만큼 결제해 쓸 수 있습니다. 백엔드를 추가할 때 OpenAI, Anthropic, Google Gemini를 고르세요.
- SSH에서 tmux 같은 전체 화면 프로그램이 앱을 켤 때, 다시 연결할 때, 화면 크기가 바뀔 때도 터미널 전체에 그려집니다.
```

## 0.22.3 — 2026-11-20

**en-US (Play, App Store)**
```
- Deleting an SSH key, group or tag, an AI backend, or a file on a server now always asks for confirmation first.
```

**ko-KR (Play)**
```
- SSH 키·그룹·태그, AI 백엔드, 서버의 파일을 지울 때 항상 먼저 확인합니다.
```

## 0.22.2 — 2026-11-16

**en-US (Play, App Store)**
```
- Notifications and other app messages now use the language you chose in Settings (they were always in English).
```

**ko-KR (Play)**
```
- 알림과 앱 문구가 설정에서 고른 언어로 나옵니다(지금까지는 늘 영어였습니다).
```

## 0.22.1 — 2026-11-14

**en-US (Play, App Store)**
```
- Agents running on servers inside tmux are now detected even when the server has no default locale.
- Shift+Enter inserts a newline in Claude Code, Codex and Gemini CLI.
- Per-host startup command (for example cd ~/proj && claude) and SSH agent forwarding.
- Paste an image into an SSH tab to upload it to the server and insert its path.
```

**ko-KR (Play)**
```
- 기본 언어가 없는 서버의 tmux 안에서 도는 에이전트도 표시됩니다.
- Claude Code, Codex, Gemini CLI에서 Shift+Enter가 줄바꿈입니다.
- 서버별 접속 후 시작 명령(예: cd ~/proj && claude)과 SSH 에이전트 포워딩.
- SSH 탭에 이미지를 붙여넣으면 서버에 올리고 경로를 입력합니다.
```
