#!/bin/bash
# Screenshots of the demo on a booted simulator: scripts/screenshots.sh <udid> <Crew.app> <out dir>
set -euo pipefail
udid=$1 app=$2 out=$3
bundle=sh.giovani.switchyard.mobile
mkdir -p "$out"
xcrun simctl bootstatus "$udid" -b >/dev/null
xcrun simctl install "$udid" "$app"
xcrun simctl status_bar "$udid" override --time 9:41 --batteryState charged --batteryLevel 100 --cellularBars 4 --wifiBars 3 || true
shoot() {
  local name=$1 screen=$2
  xcrun simctl launch --terminate-running-process "$udid" "$bundle" -demo -screen "$screen" >/dev/null
  sleep "${3:-7}"
  xcrun simctl io "$udid" screenshot --type=png "$out/$name.png" >/dev/null
}
# A first launch is slow (dyld, Speech, the simulator warming up): not one to keep.
xcrun simctl launch --terminate-running-process "$udid" "$bundle" -demo -screen home >/dev/null
sleep 10
for appearance in light dark; do
  xcrun simctl ui "$udid" appearance "$appearance"
  shoot "$appearance-home" home
  shoot "$appearance-session-running" session:d1
  shoot "$appearance-canvas-cards" session:d-canvas
  shoot "$appearance-canvas-todo" artifact:d-canvas:plan
  shoot "$appearance-canvas-board" artifact:d-canvas:architecture
  shoot "$appearance-canvas-images" artifact:d-canvas:screens
  shoot "$appearance-canvas-fallback" artifact:d-canvas:design
  shoot "$appearance-voice" voice:d4
  shoot "$appearance-canvas-markdown" artifact:d-canvas:notes
  shoot "$appearance-canvas-mermaid" artifact:d-canvas:reconnect
  shoot "$appearance-slack-channel" slack:T01/C01
  shoot "$appearance-slack-dm" slack:T01/D01
  shoot "$appearance-agents" agents
  shoot "$appearance-automations" automations
  shoot "$appearance-agent-edit" agent-edit:reviewer
  shoot "$appearance-automation-edit" automation-edit:au1
  shoot "$appearance-work-terminal" work:d1:terminal
  shoot "$appearance-work-processes" work:d1:processes
  if [ "$appearance" = light ]; then
    shoot light-slack-thread slack:T01/C01/1799998500.000100
    shoot light-slack-ios slack:T01/C02
    shoot light-slack-mention slack@:T01/C02
    shoot light-agent-start agent-start:triage
    shoot light-agent-chat session:a1
    shoot light-connect connect
    shoot light-approval session:d2
    shoot light-markdown session:d4
    shoot light-subagent session:d3
    shoot light-failed session:d6
    shoot light-new new
    shoot light-settings settings
  fi
done
xcrun simctl terminate "$udid" "$bundle" || true
ipad=$(xcrun simctl list devices available --json | python3 -c '
import json, sys
devices = json.load(sys.stdin)["devices"]
pads = [device["udid"] for runtime, group in devices.items() if "iOS" in runtime
        for device in group if device["name"].startswith("iPad")]
print(pads[-1] if pads else "")
')
if [ -n "$ipad" ]; then
  udid=$ipad
  xcrun simctl bootstatus "$udid" -b >/dev/null
  xcrun simctl install "$udid" "$app"
  xcrun simctl ui "$udid" appearance light
  shoot light-ipad-slack-split slack:T01/C01 12
  shoot light-ipad-canvas-board artifact:d-canvas:architecture 12
  xcrun simctl terminate "$udid" "$bundle" || true
fi
ls -la "$out"
