#!/bin/bash
# Fails when a commit names an email GitHub would credit to a stranger.
#
# GitHub links <username>@users.noreply.github.com to whoever owns that
# username. An agent once made up "giovani@users.noreply.github.com" with
# `git -c user.email=...`, and a stranger became a contributor on main.
#
#   scripts/check-commit-emails.sh --range <base>..<head>   # CI
#   scripts/check-commit-emails.sh --install                # local commit hook
#   <hooks>/commit-msg <message file>                       # what --install sets up
set -euo pipefail

# Known addresses, plus GitHub's <id>+<username> form: its numeric id is not
# something one guesses, so other contributors need no entry here. Someone who
# commits with a normal address gets added to this list.
allowed() {
  case "$1" in
    riccog.25@gmail.com | giovaniif@users.noreply.github.com) return 0 ;;
    noreply@github.com | noreply@anthropic.com | noreply@openai.com) return 0 ;;
  esac
  [[ "$1" =~ ^[0-9]+\+[^@[:space:]]+@users\.noreply\.github\.com$ ]]
}

bad=0
check() { # <where> <role> <email>
  local email
  email="$(printf '%s' "$3" | tr '[:upper:]' '[:lower:]')"
  allowed "$email" && return 0
  echo "$1: $2 email <$3> is not allowed" >&2
  bad=1
}

# Reads a commit message on stdin, prints the email of each co-author line.
coauthors() { sed -nE 's/^[[:space:]]*[Cc][Oo]-[Aa][Uu][Tt][Hh][Oo][Rr][Ee][Dd]-[Bb][Yy]:.*<([^>]*)>.*$/\1/p'; }

ident_email() { git var "$1" | sed -E 's/^.*<([^>]*)>.*$/\1/'; }

case "${1:-}" in
  --install)
    hook="$(git rev-parse --path-format=absolute --git-path hooks)/commit-msg"
    if [ -e "$hook" ] && ! grep -q check-commit-emails "$hook"; then
      echo "$hook exists and is not this check; not replacing it" >&2
      exit 1
    fi
    # A copy, not a link: every worktree shares it, whatever it has checked out.
    mkdir -p "$(dirname "$hook")"
    cp "$0" "$hook"
    chmod +x "$hook"
    echo "installed $hook"
    exit 0
    ;;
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
    echo "usage: $0 --range <base>..<head> | --install | <message file>" >&2
    exit 2
    ;;
  *)
    check "this commit" author "$(ident_email GIT_AUTHOR_IDENT)"
    check "this commit" committer "$(ident_email GIT_COMMITTER_IDENT)"
    while IFS= read -r email; do check "this commit" co-author "$email"; done < <(coauthors < "$1")
    ;;
esac

if [ "$bad" = 1 ]; then
  echo "Use the configured git identity: no -c user.email, --author or GIT_AUTHOR_EMAIL. A real contributor's address goes in allowed() in scripts/check-commit-emails.sh." >&2
  exit 1
fi
