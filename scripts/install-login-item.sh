#!/bin/bash
# Starts the Recipe Book server automatically at login (macOS launchd), and
# restarts it if it ever stops.
#
#   scripts/install-login-item.sh             install (or update) and start it now
#   scripts/install-login-item.sh uninstall   stop it and remove the login item
#
# To restart after pulling new code:  launchctl kickstart -k gui/$(id -u)/com.recipebook.server
# Logs: ~/Library/Logs/recipe-book.log
set -euo pipefail

LABEL="com.recipebook.server"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG="$HOME/Library/Logs/recipe-book.log"
DOMAIN="gui/$(id -u)"

if [ "${1:-}" = "uninstall" ]; then
  launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
  rm -f "$PLIST"
  echo "Removed the login item. The server will no longer start automatically."
  exit 0
fi

NODE="$(command -v node || true)"
if [ -z "$NODE" ] || [ ! -x "$NODE" ]; then echo "Could not find node. Install Node.js first." >&2; exit 1; fi
if [ ! -d "$ROOT/node_modules" ]; then echo "Run 'npm install' in $ROOT first." >&2; exit 1; fi

PORT="$(grep -E '^PORT=' "$ROOT/.env" 2>/dev/null | head -1 | cut -d= -f2 || true)"
PORT="${PORT:-5757}"

# Stop our own job first, so anything still listening afterwards is someone else's.
launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
if lsof -nP -iTCP:"$PORT" -sTCP:LISTEN >/dev/null 2>&1; then
  echo "Port $PORT is already in use by:" >&2
  lsof -nP -iTCP:"$PORT" -sTCP:LISTEN >&2
  echo "Stop that (for example a server you started with 'npm start'), then run this again." >&2
  exit 1
fi

# launchd starts jobs with a minimal PATH. git needs to find its credential
# helper (gh or the keychain one) to push when you click Refresh Live Site.
AGENT_PATH="$(dirname "$NODE"):/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
xml() { printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'; }

mkdir -p "$HOME/Library/LaunchAgents" "$HOME/Library/Logs"
cat > "$PLIST" <<PLIST_EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$(xml "$NODE")</string>
    <string>$(xml "$ROOT/server/index.js")</string>
  </array>
  <key>WorkingDirectory</key><string>$(xml "$ROOT")</string>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>$(xml "$AGENT_PATH")</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardOutPath</key><string>$(xml "$LOG")</string>
  <key>StandardErrorPath</key><string>$(xml "$LOG")</string>
</dict>
</plist>
PLIST_EOF

plutil -lint "$PLIST" >/dev/null
launchctl bootstrap "$DOMAIN" "$PLIST"
launchctl kickstart -k "$DOMAIN/$LABEL"

for _ in $(seq 1 20); do
  if curl -fsS -o /dev/null "http://localhost:$PORT/api/recipes" 2>/dev/null; then
    echo "Installed. The Recipe Book server is running at http://localhost:$PORT and will start at every login."
    echo "Logs: $LOG"
    exit 0
  fi
  sleep 0.5
done
echo "Installed, but the server did not answer on port $PORT. Check the log: $LOG" >&2
exit 1
