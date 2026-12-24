#!/usr/bin/env bash
set -euo pipefail
kind="${1:?usage: run tidy | run <patrol|maintain|review|verify|babysit> [args]}"
shift
dir="${YV_LOOPS_CHECKOUT:-$HOME/.local/share/switchyard-loops/crew}"
if [ ! -d "$dir/.git" ]; then
  mkdir -p "$(dirname "$dir")"
  git clone -q git@github.com:giovaniif/crew.git "$dir"
fi
if ! git -C "$dir" fetch -q --prune origin; then
  [ "$kind" = "tidy" ] || exit 1
fi
git -C "$dir" checkout -q --detach origin/main
git -C "$dir" reset -q --hard origin/main
(cd "$dir" && bun install --silent --frozen-lockfile --filter @crew/verify >/dev/null)
if [ "$kind" = "tidy" ]; then
  exec "$dir/tools/verify/yv" loop tidy
fi
out="$("$dir/tools/verify/yv" loop run "$kind" --checkout "$dir" "$@")" || true
echo "$out"
if ! printf '%s' "$out" | jq -e '.ok' >/dev/null 2>&1; then
  stamp="$HOME/.local/state/switchyard-verify/loops/$kind.alerted"
  mkdir -p "$(dirname "$stamp")"
  if [ ! -f "$stamp" ] || [ -n "$(find "$stamp" -mmin +60)" ]; then
    touch "$stamp"
    "$dir/tools/verify/yv" notify "Loop $kind did not start: $(printf '%s' "$out" | jq -r '.problems[0].msg // "unknown error"' 2>/dev/null)" --title "Crew loops" >/dev/null || true
  fi
  exit 1
fi
