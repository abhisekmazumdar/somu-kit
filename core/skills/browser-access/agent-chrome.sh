#!/usr/bin/env bash
# Agent Chrome: a separate Chrome with its own profile and debugging port.
# It never shows Chrome's "Allow remote debugging" dialog. Linux and macOS.
# It runs headless, so no window can take the user's focus. The profile keeps
# its logins between headless and headed runs: same Chrome, same keychain key.
#
#   agent-chrome start [--headed]  start it (does nothing if already up)
#   agent-chrome login [url]       reopen it with a window for the user to log
#                                  in; when they quit it, it comes back headless
#   agent-chrome stop              close it cleanly, so it keeps its logins
#   agent-chrome status            print the address and mode, exit 1 if down
#   agent-chrome install           copy this script to ~/.local/bin/agent-chrome
#
# Overrides: AGENT_CHROME_PORT (9223), AGENT_CHROME_DIR (~/.cache/agent-chrome),
# AGENT_CHROME_BIN (found below).
set -euo pipefail

PORT="${AGENT_CHROME_PORT:-9223}"
DIR="${AGENT_CHROME_DIR:-$HOME/.cache/agent-chrome}"
URL="http://127.0.0.1:$PORT"
MAC_APP="/Applications/Google Chrome.app"

find_bin() {
  if [ -n "${AGENT_CHROME_BIN:-}" ]; then echo "$AGENT_CHROME_BIN"; return; fi
  local mac="$MAC_APP/Contents/MacOS/Google Chrome"
  if [ -x "$mac" ]; then echo "$mac"; return; fi
  local b
  for b in google-chrome google-chrome-stable chromium chromium-browser; do
    if command -v "$b" >/dev/null 2>&1; then command -v "$b"; return; fi
  done
  echo "No Chrome found. Set AGENT_CHROME_BIN." >&2
  exit 2
}

up() { curl -fsS --max-time 2 "$URL/json/version" >/dev/null 2>&1; }
pids() { pgrep -f -- "--user-data-dir=$DIR( |$)" || true; }
gone_within() { # seconds
  local i
  for i in $(seq 1 $(($1 * 4))); do [ -z "$(pids)" ] && return 0; sleep 0.25; done
  return 1
}
up_within() { # seconds
  local i
  for i in $(seq 1 $(($1 * 4))); do up && return 0; sleep 0.25; done
  return 1
}
ws_url() {
  curl -fsS --max-time 2 "$URL/json/version" |
    sed -n 's/.*"webSocketDebuggerUrl": *"\([^"]*\)".*/\1/p'
}
cdp() { # method [params-json]: one browser-level CDP call, needs node
  local params="${2:-}"
  [ -n "$params" ] || params='{}'
  node -e '
    const ws = new WebSocket(process.argv[1]);
    ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: process.argv[2],
      params: JSON.parse(process.argv[3]) }));
    ws.onmessage = () => process.exit(0);
    ws.onerror = () => process.exit(1);
    setTimeout(() => process.exit(1), 5000);
  ' "$(ws_url)" "$1" "$params"
}
mode() {
  local p
  for p in $(pids); do
    ps -o command= -p "$p" 2>/dev/null | grep -q -- '--headless' && { echo headless; return; }
  done
  echo headed
}

# Headless Chrome says "HeadlessChrome" in its user agent, and some sites
# challenge or log out on that. Send the normal one for this Chrome version.
user_agent() {
  local bin="$1" version os
  if [ -f "$MAC_APP/Contents/Info.plist" ] && [ "$bin" = "$MAC_APP/Contents/MacOS/Google Chrome" ]; then
    version="$(defaults read "$MAC_APP/Contents/Info" CFBundleShortVersionString 2>/dev/null || true)"
  else
    version="$("$bin" --version 2>/dev/null | grep -oE '[0-9]+(\.[0-9]+)+' | head -1 || true)"
  fi
  version="${version%%.*}"
  [ -n "$version" ] || return 0
  case "$(uname -s)" in
    Darwin) os="Macintosh; Intel Mac OS X 10_15_7" ;;
    *) os="X11; Linux x86_64" ;;
  esac
  echo "Mozilla/5.0 ($os) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/$version.0.0.0 Safari/537.36"
}

launch() { # headless | headed | login <url>
  local bin ua
  bin="$(find_bin)"
  mkdir -p "$DIR"
  # 127.0.0.1 only: the port has no password and controls every tab.
  # The --disable-* flags keep pages at full speed behind other windows.
  local args=(--remote-debugging-port="$PORT" --remote-debugging-address=127.0.0.1
    --user-data-dir="$DIR" --no-first-run --no-default-browser-check
    --disable-backgrounding-occluded-windows --disable-renderer-backgrounding
    --disable-background-timer-throttling)
  case "$1" in
    headless)
      ua="$(user_agent "$bin")"
      args+=(--headless)
      [ -n "$ua" ] && args+=(--user-agent="$ua")
      args+=(about:blank)
      ;;
    headed)
      # A window Chrome opens itself takes focus on macOS. So start with none
      # and open the first tab in the background below. Without node, a start
      # window takes focus once.
      if command -v node >/dev/null 2>&1; then args+=(--no-startup-window); else args+=(about:blank); fi
      ;;
    login) args+=("$2") ;; # in front on purpose: the user is about to type
  esac
  nohup "$bin" "${args[@]}" >"$DIR/agent-chrome.log" 2>&1 &
  if ! up_within 10; then
    echo "Chrome didn't start. Log: $DIR/agent-chrome.log" >&2
    exit 1
  fi
  if [ "$1" = headed ] && command -v node >/dev/null 2>&1; then
    cdp Target.createTarget '{"url":"about:blank","background":true}' || true
  fi
}

stop() {
  if [ -z "$(pids)" ]; then echo "not running"; return 0; fi
  # Asking Chrome to close saves its cookies. A kill can lose recent logins.
  if up && command -v node >/dev/null 2>&1; then
    cdp Browser.close || true
    gone_within 10 && { echo "stopped"; return 0; }
  fi
  kill -TERM $(pids) 2>/dev/null || true
  gone_within 10 || kill -KILL $(pids) 2>/dev/null || true
  echo "stopped (killed: logins from the last 30 seconds may be lost)"
}

case "${1:-}" in
  start)
    if up; then echo "$URL"; exit 0; fi
    if [ -n "$(pids)" ]; then
      echo "Agent Chrome is running but not answering on port $PORT. Run: agent-chrome stop" >&2
      exit 1
    fi
    if [ "${2:-}" = --headed ]; then launch headed; else launch headless; fi
    echo "$URL"
    ;;
  login)
    stop >/dev/null
    launch login "${2:-about:blank}"
    echo "Log in to every site the agents need in the Agent Chrome window."
    echo "Then quit that Chrome (Cmd+Q on macOS, close its last window on Linux)."
    echo "It comes back headless with the same logins. Ctrl+C keeps the window."
    while [ -n "$(pids)" ]; do sleep 1; done
    launch headless
    echo "$URL (headless)"
    ;;
  stop) stop ;;
  status)
    if up; then echo "$URL ($(mode))"; exit 0; fi
    if [ -n "$(pids)" ]; then echo "not answering on port $PORT"; else echo "not running"; fi
    exit 1
    ;;
  install)
    dest="$HOME/.local/bin/agent-chrome"
    src="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/$(basename "${BASH_SOURCE[0]}")"
    mkdir -p "$(dirname "$dest")"
    [ "$src" = "$dest" ] || cmp -s "$src" "$dest" || install -m 755 "$src" "$dest"
    echo "$dest"
    ;;
  *)
    echo "usage: agent-chrome start [--headed] | login [url] | stop | status | install" >&2
    exit 2
    ;;
esac
