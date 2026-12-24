#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
command -v xcodegen >/dev/null || { echo "Install XcodeGen: brew install xcodegen" >&2; exit 1; }
command -v bun >/dev/null || { echo "Install Bun to bundle the Mermaid renderer." >&2; exit 1; }
(cd ../.. && bun install --frozen-lockfile --filter @crew/mobile --filter @crew/web)
bun mermaid/bundle.ts
swift scripts/icon.swift ../desktop/src-tauri/icons/source.png Crew/Assets.xcassets/AppIcon.appiconset/AppIcon.png
xcodegen generate
