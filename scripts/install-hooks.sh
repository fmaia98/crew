#!/bin/bash
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
hooks="$(git rev-parse --path-format=absolute --git-path hooks)"
fallback="$hooks/crew-check-commit-emails"
mkdir -p "$hooks"

for name in pre-commit commit-msg; do
  hook="$hooks/$name"
  if [ -e "$hook" ] && ! grep -qE "crew-check-commit-emails|check-commit-emails" "$hook"; then
    echo "$hook exists and is not Crew's; not replacing it" >&2
    exit 1
  fi
done

cp "$here/check-commit-emails.sh" "$fallback"
chmod +x "$fallback"

for name in pre-commit commit-msg; do
  hook="$hooks/$name"
  cat > "$hook.new" <<'HOOK'
#!/bin/bash
name="$(basename "$0")"
checkout="$(git rev-parse --show-toplevel)/.githooks/$name"
[ -x "$checkout" ] && exec "$checkout" "$@"
[ "$name" = commit-msg ] && exec "$(dirname "$0")/crew-check-commit-emails" "$@"
exit 0
HOOK
  chmod +x "$hook.new"
  mv "$hook.new" "$hook"
  echo "installed $hook"
done
