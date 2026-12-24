# Code rules

What the code has to look like, and what checks it. The commit hook and CI run the same tool, so a rule here is one a machine enforces.

```sh
scripts/install-hooks.sh                    # once per clone; every worktree shares it
bun tools/quality/src/cli.ts                # comments, backend and ui rules
bun tools/quality/src/cli.ts comments --fix # remove comments
tools/quality/node_modules/.bin/biome check --write .
cargo fmt --all && cargo clippy -p yardd --all-targets -- -D warnings
```

Run `(cd tools/quality && bun install)` first in a new checkout.

## No comments

No comments in code, in any language: Rust, TypeScript, Swift, CSS, HTML, shell, YAML, TOML, Dockerfiles. Doc comments and `TODO` count. Only a `#!` line is allowed.

- Say it with a name, a type, a smaller function or a test whose title states the rule.
- A reason that no name can carry goes in `docs/`, the PR or the commit message.
- Lint suppressions are comments too, so there are none. Change the code, or change the rule in `biome.json` or `Cargo.toml`, where everyone sees it.
- Markdown is prose and is not checked.

## Backend: modules and layers

`crates/yardd/src` has one folder per business area: `engines`, `sessions`, `agents`, `slack`, `automations`, `connectors`, `hosts`, `workspace`, `artifacts`, `design`, `voice`, `notifications`.

| Layer | Holds | May use |
|---|---|---|
| `domain` | Decisions and types. No I/O, no clock, no async runtime. | its own `domain`, `shared` |
| `infra` | Disk, processes, network, SQLite. | its own `domain` and `infra`, `shared`, `platform` |
| `application` | Use cases: reads state, decides with `domain`, acts through `infra`. | its own module, other modules' `mod.rs`, `app`, `platform`, `shared` |

Around the modules:

- `shared`: a pure kernel. Uses nothing else.
- `platform`: the clock, paths, keys, TLS and web origins. Uses only `shared`.
- `app`: `App`, the state every use case receives.
- `transport`: the WebSocket. Only `main.rs` uses it.

A module's `mod.rs` keeps its layers private and names each thing it exports. Rust itself refuses a path past it; `tools/quality/src/modules.ts` checks the rest.

`crates/yardd/modules.json` lists which modules each module uses. A new dependency fails until it is added there, where a reviewer sees it. A dependency that is gone fails too, until it is removed from the list.

What the rules do not fix yet: modules still depend on each other in circles (`sessions`, `agents`, `slack` and `engines` most of all), because use cases take the whole `App`. The list stops new circles from appearing unnoticed; breaking the old ones is work to do one edge at a time.

## Frontend: Feature-Sliced Design

`ui/src` follows [Feature-Sliced Design](https://feature-sliced.design). Layers, from top to bottom: `app`, `pages`, `widgets`, `features`, `entities`, `shared`.

- A file imports only from layers below its own.
- Slices of one layer do not import each other. An entity that must know another uses that entity's `@x/<name>.ts`.
- Outside a slice, import its `index.ts` (`@/entities/session`), never a file inside it. Inside a slice, use relative paths.
- Files sit in a segment: `ui`, `model`, `lib`, `api` or `config`.
- No `export *`, no import cycles.

`tools/quality/src/layers.ts` checks this. It also fails on an import of a file or a name that does not exist, because `tsc` is never run here. It covers `ui/src` only: `ui/test`, `verify` and `mobile/mermaid` may import a file inside a slice.

## Lint and format

- Rust: `rustfmt.toml`, clippy with warnings as errors. The four allowed lints are in the workspace `Cargo.toml`.
- TypeScript and CSS: Biome, warnings as errors. `biome.json` lists the rules that are off.

## Every PR shows what it did

A PR body needs at least one image or video, whatever the change. A PR that touches `ui/` needs before and after at mobile and desktop. `verify/yv pr visuals <pr>` checks it, in the `Visual evidence` workflow and in the land gate. The only exception is a `release/X.Y.Z` PR that changes nothing but versions and the changelog.

| Change | Show | Make it with |
|---|---|---|
| Something on screen | before and after, both viewports | `verify/yv shot`, `drive`, `annotate` |
| A flow or an animation | a recording | `verify/yv drive … --video` |
| Backend, CLI, CI, docs | the command and its output, before and after when it changed | `verify/yv term --cmd "…"` |

Then `verify/yv assets push <file>... --label pr-<n>` returns the Markdown to paste. `verify/yv evidence publish` does all of this for a bundle. Check a draft before opening the PR with `verify/yv pr visuals --body-file body.md`.
