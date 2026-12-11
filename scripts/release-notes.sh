#!/usr/bin/env bash
# 릴리스 설명 만들기: CHANGELOG.md의 그 버전 절(바뀐 점) + 설치 안내.
#   scripts/release-notes.sh 0.22.4 > notes.md
# release.yml이 드래프트를 만들 때 쓰고, 이미 나간 릴리스를 고칠 때는
#   gh release edit v0.22.4 --notes-file <(scripts/release-notes.sh 0.22.4)
set -euo pipefail
ver="${1#v}"
root="$(cd "$(dirname "$0")/.." && pwd)"
section="$(awk -v v="$ver" '
  $0 ~ "^## \\[" v "\\]" { on = 1; next }
  on && /^## \[/ { exit }
  on { print }
' "$root/CHANGELOG.md" | sed -e '/./,$!d' | sed -e :a -e '/^\n*$/{$d;N;ba' -e '}')"
if [ -z "$section" ]; then
  echo "CHANGELOG.md has no section for $ver" >&2
  exit 1
fi
printf '## What changed\n\n%s\n\n## Install\n\nDownload the installer for your platform from the assets below.\n\n- macOS: signed with Developer ID and notarized — opens normally. Or `brew tap cuter74-dev/tap && brew trust cuter74-dev/tap && brew install --cask wowterminal`.\n- Windows: unsigned, SmartScreen may warn → More info → Run anyway.\n\nFull history: [CHANGELOG.md](https://github.com/cuter74-dev/wowTerminal/blob/main/CHANGELOG.md)\n' "$section"
