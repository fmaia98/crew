#!/usr/bin/env bash
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
share="$HOME/.local/share/switchyard-loops"
units="$HOME/.config/systemd/user"
mkdir -p "$share" "$units"
install -m 755 "$here/run.sh" "$share/run"
if [ ! -d "$share/crew/.git" ]; then
  git clone -q git@github.com:giovaniif/crew.git "$share/crew"
fi

path="$HOME/.bun/bin:$HOME/.local/bin:$HOME/.cargo/bin:$(dirname "$(command -v node)"):/usr/local/bin:/usr/bin:/bin"
cat > "$units/switchyard-loop@.service" <<UNIT
[Unit]
Description=Crew agent loop: %i (starts a session on the live yardd)
After=yardd.service network-online.target
Wants=network-online.target

[Service]
Type=oneshot
Environment="PATH=$path"
ExecStart=%h/.local/share/switchyard-loops/run %i
TimeoutStartSec=10min
Nice=10
UNIT

cat > "$units/switchyard-loop-tidy.service" <<UNIT
[Unit]
Description=Crew: archive finished agent-loop sessions
After=yardd.service

[Service]
Type=oneshot
Environment="PATH=$path"
ExecStart=%h/.local/share/switchyard-loops/run tidy
TimeoutStartSec=5min
Nice=10
UNIT
cat > "$units/switchyard-loop-tidy.timer" <<UNIT
[Unit]
Description=Crew: archive finished agent-loop sessions every 5 minutes

[Timer]
OnCalendar=*:0/5
Persistent=false

[Install]
WantedBy=timers.target
UNIT

systemctl --user daemon-reload
if [ "${1:-}" = "--enable" ]; then
  systemctl --user enable --now switchyard-loop-tidy.timer
  "$here/../yv" loop automations --apply
fi
systemctl --user list-timers --all --no-pager | grep -E "NEXT|crew-loop" || true
