# Contributing

Thanks for looking. Crew is small and young, so issues and pull requests are both welcome. For anything bigger than a fix, open an issue first so we can agree on the shape. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) has the decisions and how each part works; read it before changing behaviour.

## Your first pull request

You need Git, [Bun](https://bun.sh) and [Rust](https://rustup.rs). No account, subscription or API key: the tests drive scripted engines.

1. Fork the repository and clone your fork.
2. Commit with your GitHub noreply address, so GitHub credits you and nobody else. Copy it from <https://github.com/settings/emails> (it looks like `123+you@users.noreply.github.com`) and run `git config user.email "123+you@users.noreply.github.com"` in the clone, with your address.
3. Run `bun run setup`. It installs every package and the commit hooks, which run the fast checks on what you commit.
4. Make the change on a branch, with a test that fails without it.
5. Run `bun run check` and `bun run test`. `bun run fix` repairs formatting and removes comments.
6. Open the pull request and fill in the template. Every pull request shows an image or a video of what it did: drag the files into the description. A change in `apps/web` needs before and after, at phone and desktop width, labelled so in the text.

Then:

- On your first pull request a maintainer has to approve the CI run, so it may wait a while.
- CI runs every check below. It has no secrets on a fork and needs none.
- A review bot, [cubic](https://cubic.dev), comments on the code. It is an adviser: answer or fix what it finds, and say so when it is wrong. A maintainer decides.

Using a coding agent is fine. It should read [AGENTS.md](AGENTS.md) (Claude Code, Codex and most others do so on their own), and you answer for what it writes.

## What CI checks

| Check | What it wants | Run it yourself |
|---|---|---|
| `rules` | No comments, package boundaries, backend modules, UI layers, lint, format, commit emails ([docs/CODE_RULES.md](docs/CODE_RULES.md)) | `bun run check:rules && bun run check:js` |
| `yardd` | rustfmt, clippy without warnings, the daemon's tests | `bun run check:rust && cargo test -p yardd` |
| `ui` | `rules` passed, the UI's tests, a production build, the iOS app's diagram bundle | `bun run --filter @crew/web test && bun run --filter @crew/web build && bun run --filter @crew/mobile mermaid` |
| `sidecar` | The Claude sidecar's tests | `bun run --filter @crew/claude-sidecar test` |
| `verify` | The real app, built and driven in Chromium | `tools/verify/yv selftest --smoke`, after `(cd tools/verify && bunx playwright install --with-deps chromium)` once |
| `visual-evidence` | An image or video in the description | `tools/verify/yv pr visuals --body-file body.md` |
| `dependencies / osv-scan` | No new dependency with a known vulnerability | |
| `codeql` | No new security finding in the code or the workflows | |
| `simulator`, `dmg`, `image`, `package` | The iOS app, the Mac app, the Docker image and the Linux package still build. `image` and `package` run when anything they contain changes. `simulator` and `dmg` need a Mac, so they run only when their own files change; `main` builds the Mac app after each merge. | |

If the `rules` check refuses your commit emails, set the address as in step 2, then rewrite your commits: `git rebase origin/main --exec 'git commit --amend --no-edit --reset-author'`, and force-push your branch.

## Layout

One workspace: `bun install` at the root installs everything, and there is one `bun.lock` and one `Cargo.lock`.

| Path | What it is |
|---|---|
| `apps/daemon` | yardd, the Rust daemon. Owns agent processes, the event log (SQLite), terminals, worktrees, host stats and remote hosts. Serves the UI and a WebSocket. |
| `apps/web` | The UI, React + Vite. Talks only to yardd's WebSocket. |
| `apps/desktop` | The Tauri window: starts yardd if needed and loads its page. |
| `apps/mobile` | The native iPhone and iPad app, SwiftUI ([its guide](apps/mobile/README.md)). |
| `packages/claude-sidecar` | Bun/TypeScript bridge to the Claude Agent SDK, one process per Claude session, JSON lines over stdio. |
| `packages/fixtures` | Data that the tests of more than one app must agree on. |
| `tools` | The rule checker, the verification CLI and the screenshot generator. |
| `scripts` | Host installers, the release script and the commit hooks. |
| `.agents/skills` | Instructions for coding agents. `.claude/skills` links to them. |

A new package is a folder in one of the three with a `package.json` named `@crew/<folder>`. Import it by name, never with a relative path.

Codex is driven directly from Rust through `codex app-server`. Every engine is normalized to one event list (`apps/web/src/shared/api/protocol.ts` and yardd change together).

## Run from source

Install `codex` and `claude` and log in if you want real sessions.

```bash
bun run setup
bun run --filter @crew/web build
YARD_PORT=47790 YARD_DATA_DIR=/tmp/yard-dev cargo run -p yardd
```

Then open http://127.0.0.1:47790. Without `YARD_DATA_DIR` it uses your real `~/.yard`, and without `YARD_PORT` it takes 47717, where the desktop app's daemon usually runs. For UI work with hot reload, start yardd with `YARD_ALLOW_ORIGIN=http://localhost:5173` as well, then run `VITE_YARD_WS=ws://127.0.0.1:47790/ws bun run dev`.

Settings, all optional: `YARD_MIN_FREE_GB` (default 2) is the free memory below which new sessions queue.

## Desktop app

```bash
apps/desktop/build.sh
open target/release/bundle/macos/Crew.app
```

`apps/desktop/build.sh` builds the UI, compiles the Claude sidecar with `bun build --compile`, builds yardd in release and bundles all three into `Crew.app/Contents/Resources/yard`, so the app runs without the repo, Bun or Rust. It caps Cargo at `CARGO_BUILD_JOBS=2` unless you set it.

- Closing the app leaves yardd and its sessions running; `pkill -x yardd` stops them. yardd logs to `~/.yard/yardd.log` when the app starts it.
- If a yardd from another build is already running, the app uses it and says so in the title rather than stopping it.
- `CREW_PORT=47728 YARD_DATA_DIR=/tmp/yard-test Crew.app/Contents/MacOS/crew` runs a second copy next to the real one.
- `cargo run -p crew` falls back to the repo's builds of yardd, the UI and the sidecar.

CI builds a signed, notarized DMG on every push to `main` and keeps it in the run's artifacts (`.github/workflows/macos-app.yml`). Signing reads the repository secrets listed in `.github/scripts/macos-sign.sh`; without them the DMG is ad-hoc signed. `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` sign the in-app update package (its public key is in `apps/desktop/src-tauri/tauri.conf.json`); losing the private key means users must download the DMG again to get a build with a new key.

## Commit hooks

Run `scripts/install-hooks.sh` once per clone. Before a commit it checks the staged files for comments, lint and format, and the backend and frontend import rules. CI runs the same checks. [docs/CODE_RULES.md](docs/CODE_RULES.md) explains each one.

It also refuses an email GitHub would credit to someone else. CI runs the same check on every PR. Your GitHub noreply address (`<id>+<username>@users.noreply.github.com`) always passes; to commit with another address, add it to the list in the script.

## Tests

```bash
bun run test                                # every package, one after the other
cargo test -p yardd                         # unit tests and the daemon integration suite
bun run --filter @crew/web test             # reducers and attachment helpers
bun run --filter @crew/claude-sidecar test  # the Claude message builder
```

The integration tests start the real yardd on free ports with temporary data folders and drive it over its WebSocket. A scripted `codex app-server` (`apps/daemon/tests/fake-codex`) stands in for Codex, and a fake `ssh` runs the remote installer locally, so nothing needs a login, the network or your subscriptions, and the suite is safe next to a running yardd.

Compiling isn't proof: for anything user-visible, drive the feature through the WebSocket or the UI and check what comes back. `tools/verify/yv` does that for you: `tools/verify/yv iso up && tools/verify/yv iso seed` starts an isolated daemon with scripted engines, `tools/verify/yv shot new` screenshots it, and `tools/verify/yv map run <area>` runs the feature map in `tools/verify/features`. See [docs/VERIFICATION.md](docs/VERIFICATION.md).

## Pull requests

Every PR body shows at least one image or video. A change in `apps/web/` shows before and after, at mobile and desktop. A change with no screen shows the command you ran: `tools/verify/yv term --cmd "cargo test -p yardd"` draws it. Uploading an image to the PR on GitHub counts too.

## Screenshots

`tools/screenshots/run.sh` regenerates `docs/screenshots` with scripted engines (`tools/screenshots/bin`): two throwaway daemons, demo repositories and Playwright, with no account or model calls. Build `target/debug/yardd` first.

## Releasing

1. Add a `## X.Y.Z (date)` section to [CHANGELOG.md](CHANGELOG.md): what changed, for people who use the app. It becomes the release notes, on GitHub and in the app's update window. Committing it is optional.
2. Run `scripts/release.sh X.Y.Z`. That's all.

The script never switches your checkout. It builds the release commit from `origin/main` in a temporary worktree: your changelog section, and every version (yardd, the app, `tauri.conf.json`, `Cargo.lock`) set to `X.Y.Z`. It pushes that as `release/X.Y.Z`, opens the PR `release: X.Y.Z` and turns on auto-merge (squash), so it merges once the required checks pass. `--dry-run` makes the commit and shows it without pushing anything. It refuses a version without a changelog section, one that is already tagged or released, and one not newer than `main`'s. If `main` moves before the checks finish, the protected branch wants the PR updated: use Update branch on the PR.

The merge starts `.github/workflows/release.yml` (on any push to `main` that changes a version file). It checks that the versions agree, that `X.Y.Z` has a changelog section and is not released yet (otherwise it stops with nothing to do), then runs CI on the merged commit, builds the signed DMG, the signed update package (`Crew.app.tar.gz` and `latest.json`, which installed apps poll; its `notes` are the changelog section) and both Linux packages, and publishes the release, which creates the tag `vX.Y.Z` on that commit. Then it tags the Docker image `X.Y.Z`. A tag made by the workflow starts no other workflow, which is why all of this lives in one. If a publish fails, use Re-run failed jobs on its run, or Actions → Release → Run workflow on `main`: it publishes the version on `main` if that version has no release, and never publishes one twice.

Asset names never change, so `releases/latest/download/Crew.dmg` and the server installer always get the newest release.

## License

Crew is under [Apache-2.0](LICENSE). Unless you say otherwise, what you contribute is under the same license, as its section 5 describes. There is nothing to sign.

## Conventions

- Agent output is untrusted: render it as React elements, never as HTML.
- yardd binds loopback by default and always checks the WebSocket `Origin`. Never match `Origin` against `Host`.
- Add an event type only when no existing one fits. Add a dependency only when it earns its place.
- No comments in code. See [docs/CODE_RULES.md](docs/CODE_RULES.md).
