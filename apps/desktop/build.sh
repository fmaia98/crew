#!/bin/bash
set -e

here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../.." && pwd)"
cd "$root"

export CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-2}"
if ! command -v cargo >/dev/null 2>&1 && [ -d /opt/homebrew/opt/rustup/bin ]; then
  export PATH="/opt/homebrew/opt/rustup/bin:$PATH"
fi

YARD_BUILD_ID="$(git rev-parse --short HEAD 2>/dev/null || echo dev)"
if [ "$YARD_BUILD_ID" != dev ] && [ -n "$(git status --porcelain --untracked-files=no 2>/dev/null)" ]; then
  YARD_BUILD_ID="$YARD_BUILD_ID-dirty"
fi
export YARD_BUILD_ID
echo "build id: $YARD_BUILD_ID"

echo "==> dependencies"
bun install --frozen-lockfile --filter @crew/web --filter @crew/claude-sidecar --filter @crew/desktop

echo "==> UI"
(cd apps/web && bunx vite build)

echo "==> Claude sidecar"
mkdir -p target/sidecar
(cd packages/claude-sidecar \
  && bun build --compile src/main.ts --outfile "$root/target/sidecar/yard-claude")

echo "==> yardd"
cargo build --release -p yardd

echo "==> app"
(cd apps/desktop && bunx tauri build --bundles app --config src-tauri/tauri.bundle.json)

echo
echo "$root/target/release/bundle/macos/Crew.app"
