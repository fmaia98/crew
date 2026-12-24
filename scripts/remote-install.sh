#!/bin/bash
set -euo pipefail

port="${1:-47717}"
release="${CREW_RELEASE_URL:-https://github.com/giovaniif/crew/releases/latest/download}"
dest="$HOME/.local/share/switchyard"

fail() {
  echo "@@fail $*"
  echo "error: $*" >&2
  exit 1
}

case "$(uname -s)-$(uname -m)" in
  Linux-x86_64 | Linux-amd64) asset=crew-linux-x64.tar.gz ;;
  Linux-aarch64 | Linux-arm64) asset=crew-linux-arm64.tar.gz ;;
  Darwin-*) fail "this is a Mac: install the Crew app on it instead" ;;
  *) fail "unsupported system $(uname -s) $(uname -m)" ;;
esac

fetch() {
  if command -v curl >/dev/null; then
    curl -fsSL --retry 2 "$1" -o "$2"
  elif command -v wget >/dev/null; then
    wget -q "$1" -O "$2"
  else
    fail "needs curl or wget to download Crew"
  fi
}

health() {
  if command -v curl >/dev/null; then
    curl -fsS "http://127.0.0.1:$port/health" 2>/dev/null || true
  else
    wget -qO- "http://127.0.0.1:$port/health" 2>/dev/null || true
  fi
}

if [ ! -d "$dest" ] && [ -n "$(health)" ]; then
  fail "a Crew this installer did not set up (perhaps the Docker image) already runs on port $port; update it where it runs"
fi

live() {
  if command -v curl >/dev/null; then
    curl -fsS "http://127.0.0.1:$port/live" 2>/dev/null || true
  else
    wget -qO- "http://127.0.0.1:$port/live" 2>/dev/null || true
  fi
}
live_before="$(live)"
running_before="$(health)"

echo "Downloading $asset"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
fetch "$release/$asset" "$tmp/crew.tar.gz" || fail "could not download $release/$asset"
tar -xzf "$tmp/crew.tar.gz" -C "$tmp" || fail "the download is not a valid archive"
[ -x "$tmp/crew/bin/yardd" ] || fail "the archive has no yardd"

echo "Installing to $dest"
mkdir -p "$(dirname "$dest")"
rm -rf "$dest.new" "$dest.old"
mv "$tmp/crew" "$dest.new"
if [ -e "$dest" ]; then
  mv "$dest" "$dest.old"
  [ -f "$dest.old/yardd.pid" ] && mv "$dest.old/yardd.pid" "$dest.new/yardd.pid"
fi
mv "$dest.new" "$dest"
rm -rf "$dest.old"
echo "Installed $(cat "$dest/VERSION" 2>/dev/null || echo "an unknown version")"

user_shell="${SHELL:-/bin/bash}"
login_path="$("$user_shell" -ilc 'printf "\n__PATH__%s\n" "$PATH"' </dev/null 2>/dev/null | sed -n 's/^__PATH__//p' | tail -1 || true)"
[ -n "$login_path" ] || login_path="$("$user_shell" -lc 'printf %s "$PATH"' </dev/null 2>/dev/null || true)"
[ -n "$login_path" ] || login_path="$PATH"
login_path="$HOME/.local/bin:$login_path"

export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
if [ -z "${CREW_NO_SYSTEMD:-}" ] && systemctl --user show-environment >/dev/null 2>&1; then
  unit="$HOME/.config/systemd/user/yardd.service"
  mkdir -p "$(dirname "$unit")"
  cat > "$unit" <<EOF
[Unit]
Description=Crew daemon (yardd)
After=network-online.target

[Service]
WorkingDirectory=$HOME
ExecStart=$dest/bin/yardd
Environment=YARD_PORT=$port
Environment=YARD_ROOT=$dest
Environment=YARD_SIDECAR=$dest/bin/yard-claude
Environment=PATH=$login_path
Restart=on-failure
RestartSec=3

[Install]
WantedBy=default.target
EOF
  systemctl --user daemon-reload
  systemctl --user enable yardd.service >/dev/null 2>&1
  systemctl --user restart yardd.service
  if ! loginctl show-user "$(id -un)" -p Linger 2>/dev/null | grep -q yes; then
    loginctl enable-linger "$(id -un)" 2>/dev/null \
      || echo "warning: could not enable lingering; yardd stops when you log out. Ask an admin to run: loginctl enable-linger $(id -un)"
  fi
  echo "Started the yardd user service"
  logs="journalctl --user -u yardd"
else
  pidfile="$dest/yardd.pid"
  if [ -f "$pidfile" ] && kill "$(cat "$pidfile")" 2>/dev/null; then
    sleep 1
  fi
  mkdir -p "$HOME/.yard"
  (
    cd "$HOME"
    YARD_PORT="$port" YARD_ROOT="$dest" YARD_SIDECAR="$dest/bin/yard-claude" PATH="$login_path" \
      nohup "$dest/bin/yardd" >>"$HOME/.yard/yardd.log" 2>&1 </dev/null &
    echo $! > "$pidfile"
  )
  echo "Started yardd in the background (no systemd user session here, so it will not restart after a reboot)"
  logs="$HOME/.yard/yardd.log"
fi

health=""
for _ in $(seq 1 30); do
  health="$(health)"
  [ -n "$health" ] && break
  sleep 0.5
done
[ -n "$health" ] || fail "yardd did not answer on port $port; see $logs"
echo "Running: $health"
if [ "$live_before" = keeper ]; then
  echo "Running turns and terminals carried on through the update"
elif [ -n "$running_before" ]; then
  echo "The old yardd ran its engines itself, so turns that were running stopped; from now on they carry on through updates"
fi

for engine in claude codex opencode grok gemini; do
  bin="$(PATH="$login_path" command -v "$engine" || true)"
  if [ -z "$bin" ]; then
    case "$engine" in claude|codex) echo "@@engine $engine missing" ;; esac
    continue
  fi
  state=ok
  if [ "$engine" = codex ] && ! PATH="$login_path" codex login status >/dev/null 2>&1; then
    state=logged-out
  fi
  if [ "$engine" = claude ] && [ -z "${CLAUDE_CODE_OAUTH_TOKEN:-}" ] && [ ! -s "$HOME/.claude/.credentials.json" ]; then
    state=logged-out
  fi
  if [ "$engine" = grok ] && PATH="$login_path" grok models 2>/dev/null | head -n 1 | grep -q 'not authenticated'; then
    state=logged-out
  fi
  echo "@@engine $engine $state"
done
echo "@@ok $health"
