#!/bin/bash
set -euo pipefail

allowed() {
  case "$1" in
    riccog.25@gmail.com | giovaniif@users.noreply.github.com) return 0 ;;
    noreply@github.com | noreply@anthropic.com | noreply@openai.com) return 0 ;;
  esac
  [[ "$1" =~ ^[0-9]+\+[^@[:space:]]+@users\.noreply\.github\.com$ ]]
}

bad=0
check() {
  local email
  email="$(printf '%s' "$3" | tr '[:upper:]' '[:lower:]')"
  allowed "$email" && return 0
  echo "$1: $2 email <$3> is not allowed" >&2
  bad=1
}

coauthors() { sed -nE 's/^[[:space:]]*[Cc][Oo]-[Aa][Uu][Tt][Hh][Oo][Rr][Ee][Dd]-[Bb][Yy]:.*<([^>]*)>.*$/\1/p'; }

ident_email() { git var "$1" | sed -E 's/^.*<([^>]*)>.*$/\1/'; }

case "${1:-}" in
  --range)
    commits="$(git rev-list "${2:?--range needs <base>..<head>}")"
    for sha in $commits; do
      check "${sha:0:8}" author "$(git show -s --format=%ae "$sha")"
      check "${sha:0:8}" committer "$(git show -s --format=%ce "$sha")"
      while IFS= read -r email; do check "${sha:0:8}" co-author "$email"; done \
        < <(git show -s --format=%B "$sha" | coauthors)
    done
    ;;
  "" | -*)
    echo "usage: $0 --range <base>..<head> | <message file>" >&2
    exit 2
    ;;
  *)
    check "this commit" author "$(ident_email GIT_AUTHOR_IDENT)"
    check "this commit" committer "$(ident_email GIT_COMMITTER_IDENT)"
    while IFS= read -r email; do check "this commit" co-author "$email"; done < <(coauthors < "$1")
    ;;
esac

if [ "$bad" = 1 ]; then
  echo "Use the configured git identity: no -c user.email, --author or GIT_AUTHOR_EMAIL. Contributors: commit with your GitHub noreply address, <id>+<login>@users.noreply.github.com, from https://github.com/settings/emails; CONTRIBUTING.md shows how to fix commits already made." >&2
  exit 1
fi
