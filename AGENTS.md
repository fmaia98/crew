# Crew agent guide

One UI for Claude Code, Codex, OpenCode and Grok sessions. Read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) before changing anything: it holds the decisions and what is already built. Read [docs/CODE_RULES.md](docs/CODE_RULES.md) before writing code: a commit hook and CI enforce it.

This is a monorepo: Bun workspaces and one Cargo workspace, one lockfile each, at the root.

| Folder | Package | What it is |
|---|---|---|
| `apps/daemon` | `@crew/daemon`, crate `yardd` | Rust daemon. Owns agent processes, the event log, terminals, host stats. Serves the UI and a WebSocket. |
| `apps/web` | `@crew/web` | React + Vite UI. Talks only to yardd over the WebSocket. |
| `apps/desktop` | `@crew/desktop`, crate `crew` | Tauri window that starts yardd and loads its page. |
| `apps/mobile` | `@crew/mobile` | Native SwiftUI app for iPhone and iPad. |
| `packages/claude-sidecar` | `@crew/claude-sidecar` | Bun/TypeScript bridge to the Claude Agent SDK, one process per Claude session. Its binary is `yard-claude`. |
| `packages/fixtures` | `@crew/fixtures` | Data that the tests of more than one app must agree on. |
| `tools/quality` | `@crew/quality` | The rule checker behind `bun run check`. |
| `tools/verify` | `@crew/verify` | The verification CLI, `tools/verify/yv`. |
| `tools/screenshots` | `@crew/screenshots` | Regenerates `docs/screenshots`. |

`AGENTS.md` is this guide for every engine; `CLAUDE.md` only imports it. Skills live in `.agents/skills/*/SKILL.md`; `.claude/skills` is a symlink to them. Edit the `.agents` side.

## Build and run

- iOS/TestFlight: read [docs/IOS_BUILDS.md](docs/IOS_BUILDS.md) before building or declaring credentials missing. The server's Expo/EAS account holds reusable iOS signing credentials; `~/signing.p12` is for the desktop app. Never print or commit secret values.

- Rust is not on `PATH` on the Mac: `export PATH=/opt/homebrew/opt/rustup/bin:$PATH` before any `cargo`. The Linux server (where the agent loops run) has it on `PATH`.
- `CARGO_BUILD_JOBS=2 cargo build -p yardd`. Keep the job cap: the machine has 8 cores, 16 GB and other work running.
- `bun run setup` once per clone: installs every package and the commit hooks. Then `bun run build`, `bun run test`, `bun run check`, `bun run fix`. One package: `bun run --filter @crew/web test`.
- Use Bun. `pnpm` is broken here. Never run `tsc` in any form.
- Test daemon, from the repo root: `YARD_PORT=<port> YARD_DATA_DIR=<temp folder> ./target/debug/yardd`. It serves `apps/web/dist` (an installed package keeps it in `ui/dist`) and finds the sidecar relative to the current directory (`YARD_ROOT` overrides). Without `YARD_DATA_DIR` it would open the user's real database in `~/.yard`.
- `/bin/bash` is 3.2. Put multi-step shell logic in a script file, not a long one-liner.

## Hard rules

- A yardd is usually running on port 47717 with the user's live sessions, started by the desktop app. Never stop it. No `pkill yardd`: kill only the PIDs you started. Never test on port 47717.
- Tests must not write under `~/.yard`. Point any data directory setting at a temp folder.
- Ports 4510-4559 belong to LocalStack. Stay out of them.
- Live agent turns spend the user's subscriptions. Tests and verification use the scripted engines; a real-engine check uses Codex on `gpt-5.6-luna`, effort `low`, with tiny prompts. The agent loops run on Claude (`tools/verify/loops.json`), capped by usage; no other Claude turns unless the task says so.
- Commit with the configured git identity. Never pass `-c user.name`/`-c user.email`, `--author` or `GIT_AUTHOR_*`, and never make up an address in a co-author line: GitHub credits `<name>@users.noreply.github.com` to whoever owns that name, which once put a stranger in the contributors. `scripts/check-commit-emails.sh` enforces it in CI and in the commit hook.
- You own this repo end to end: commit and push your work, including CI changes. Leave other repositories alone.
- Releases are numbered: write the CHANGELOG.md section, then `scripts/release.sh X.Y.Z` (see CONTRIBUTING.md): it opens the version PR with auto-merge, and its merge publishes. Other pushes to `main` build but don't publish.
- yardd binds loopback by default and always checks the WebSocket `Origin`. Keep both. Leaving loopback is opt-in through `YARD_BIND` (the container image uses `0.0.0.0`; a server behind a proxy lists loopback plus one proxy-facing address), always with `YARD_ALLOW_ORIGIN` naming the page's URL. Never match `Origin` against the `Host` header: that reopens DNS rebinding.

## Code

- **No comments**, in any language. Use names, types and tests; a reason goes in `docs/` or the PR. `bun tools/quality/src/cli.ts comments --fix` removes them.
- **Backend modules** (`apps/daemon/src/<module>/{domain,infra,application}`): `domain` does no I/O and knows only itself and `shared`; modules use each other only through `mod.rs`, and only as `apps/daemon/modules.json` lists.
- **Frontend is Feature-Sliced Design** (`apps/web/src/{app,pages,widgets,features,entities,shared}`): import only from lower layers, through a slice's `index.ts` (`@/entities/session`).
- **Packages** import each other by name (`@crew/fixtures`), never with a relative path, and list what they use in their `package.json`. `packages` never depend on `apps`; `apps` never depend on `tools`.
- Check before committing: `CARGO_BUILD_JOBS=2 bun run check`; `bun run fix` repairs what a machine can. `bun run setup` installs the commit hooks. Never skip them with `--no-verify`.
- Message and event shapes live in `apps/web/src/shared/api/protocol.ts` and in yardd. Change both together.
- Both engines are normalized to the same events. Add an event type only when no existing one fits.
- Agent output is untrusted: render it as React elements, never as HTML.
- Match the surrounding style. Add a dependency only when it earns its place.

## Verifying

- Compiling is not proof. Use the verification CLI, `tools/verify/yv` (skill: `verify`): `yv iso up && yv iso seed` starts an isolated yardd with scripted engines on a free port, `yv shot`/`yv drive` exercise the UI in headless Chromium at mobile and desktop sizes, `yv api`/`yv state` drive and read the daemon over its WebSocket. Every command prints one JSON object.
- The feature map `tools/verify/features/*.md` says what "working" means, area by area; `tools/verify/yv map run <area>` runs it. Never weaken a recipe to make it pass.
- **Every PR shows visual evidence**, whatever it changes. You have the tools: `tools/verify/yv shot`, `drive` (`--video`) and `annotate` for screens, `tools/verify/yv term --cmd "…"` for command output when there is no screen, `tools/verify/yv assets push` to get the Markdown. An `apps/web/` change needs before and after at mobile and desktop. Look at each image before you push it. `tools/verify/yv pr visuals <pr>` checks the body; CI and the land gate refuse a PR without it.
- A fix is proven with an evidence bundle (`tools/verify/yv evidence …`): base repro, the regression test failing first, head fix at both viewports, tests, design check.
- Run the tests: `CARGO_BUILD_JOBS=2 cargo test -p yardd` (daemon suite on a fake Codex, no real turns), `bun run --filter <package> test` for `@crew/web`, `@crew/claude-sidecar`, `@crew/quality` and `@crew/verify`, `tools/verify/yv selftest`. CI (`.github/workflows/ci.yml`) runs all of them on every PR.
- Say plainly what you did not verify.

## Agent PRs

- Agent fixes go through PRs, not straight to `main`: the patrol loop finds, fixes and proves one issue per run; an independent verifier posts a verdict; the land gate (`tools/verify/yv land`, settings in `tools/verify/land.json`) decides whether it could merge. It is live: a PR it finds landable (verifier PASS or PASS+NOTES at head, green checks, no open threads, nothing irreversible or self-or-CI) merges without the owner.
- Skills: `verify`, `verifier`, `babysit`, `patrol`, `map-maintenance`, `weekly-review` in `.agents/skills/`. The loops run as Crew sessions on the live yardd, started by its automations; each has an Enabled switch on the Automations page (`tools/verify/loops/README.md`).
- Agents post on GitHub as the owner, so every agent comment carries `<!-- yv:agent -->` and the owner is reached with `tools/verify/yv notify`, which shows an OS notification in his open Crew windows (no ntfy). An older yardd that does not know the op makes it exit 1 with that reason; nothing falls back.
- Overview for humans: [docs/VERIFICATION.md](docs/VERIFICATION.md).
