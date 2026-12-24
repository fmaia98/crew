# Code rules

What the code has to look like, and what checks it. The commit hook and CI run the same tool, so a rule here is one a machine enforces.

```sh
bun run setup   # once per clone: installs the packages and the commit hooks, which every worktree shares
bun run check   # the code rules below: check:rules, check:js (Biome), check:rust (rustfmt, clippy)
bun run fix     # removes comments and formats
```

## No comments

No comments in code, in any language: Rust, TypeScript, Swift, CSS, HTML, shell, YAML, TOML, Dockerfiles. Doc comments and `TODO` count. Only a `#!` line is allowed.

- Say it with a name, a type, a smaller function or a test whose title states the rule.
- A reason that no name can carry goes in `docs/`, the PR or the commit message.
- Lint suppressions are comments too, so there are none. Change the code, or change the rule in `biome.json` or `Cargo.toml`, where everyone sees it.
- Markdown is prose and is not checked.

## Packages

The repository is one workspace. Everything that builds or runs is a package in one of three folders:

| Folder | Holds | May depend on |
|---|---|---|
| `apps` | What a user runs: `daemon`, `web`, `desktop`, `mobile` | `packages`, and what another app lists in its `exports` |
| `packages` | What apps are built from: `claude-sidecar`, `fixtures` | `packages` |
| `tools` | What developers and CI run: `quality`, `verify`, `screenshots` | anything |

- A package is a folder with a `package.json` named `@crew/<folder>`, Rust and Swift ones too.
- Packages import each other by name (`@crew/web/agent-faces`) and list it in `dependencies` or `devDependencies`. A relative import never leaves its package.
- What a package offers to others is its `exports`; the rest is private.
- One `bun.lock` and one `Cargo.lock`, at the root. A version that two packages must share goes in the root `package.json` under `workspaces.catalog`.

`tools/quality/src/packages.ts` checks this for TypeScript and JavaScript, except `exports`, which Bun and Vite enforce when they resolve the import. It does not see a path in a string: a few tests and scripts still read a file of another package that way, such as the scripted engines in `apps/daemon/tests/fake-codex`.

## Backend: modules and layers

`apps/daemon/src` has one folder per business area: `engines`, `sessions`, `agents`, `slack`, `automations`, `connectors`, `hosts`, `workspace`, `artifacts`, `design`, `voice`, `notifications`.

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

`apps/daemon/modules.json` lists which modules each module uses. A new dependency fails until it is added there, where a reviewer sees it. A dependency that is gone fails too, until it is removed from the list.

What the rules do not fix yet: modules still depend on each other in circles (`sessions`, `agents`, `slack` and `engines` most of all), because use cases take the whole `App`. The list stops new circles from appearing unnoticed; breaking the old ones is work to do one edge at a time.

## Frontend: Feature-Sliced Design

`apps/web/src` follows [Feature-Sliced Design](https://feature-sliced.design). Layers, from top to bottom: `app`, `pages`, `widgets`, `features`, `entities`, `shared`.

- A file imports only from layers below its own.
- Slices of one layer do not import each other. An entity that must know another uses that entity's `@x/<name>.ts`.
- Outside a slice, import its `index.ts` (`@/entities/session`), never a file inside it. Inside a slice, use relative paths.
- Files sit in a segment: `ui`, `model`, `lib`, `api` or `config`.
- No `export *`, no import cycles.

`tools/quality/src/layers.ts` checks this. It also fails on an import of a file or a name that does not exist, because `tsc` is never run here. It covers `apps/web/src` only: `apps/web/test` may import a file inside a slice, and other packages use the `exports` of `@crew/web`.

## Lint and format

- Rust: `rustfmt.toml`, clippy with warnings as errors. The four allowed lints are in the workspace `Cargo.toml`.
- TypeScript and CSS: Biome, warnings as errors. `biome.json` lists the rules that are off.

## Every PR shows what it did

A PR body needs at least one image or video, whatever the change. A PR that touches `apps/web/` needs before and after at mobile and desktop. `tools/verify/yv pr visuals <pr>` checks it, in the `Visual evidence` workflow and in the land gate. The only exception is a `release/X.Y.Z` PR that changes nothing but versions and the changelog.

| Change | Show | Make it with |
|---|---|---|
| Something on screen | before and after, both viewports | `tools/verify/yv shot`, `drive`, `annotate` |
| A flow or an animation | a recording | `tools/verify/yv drive … --video` |
| Backend, CLI, CI, docs | the command and its output, before and after when it changed | `tools/verify/yv term --cmd "…"` |

Then `tools/verify/yv assets push <file>... --label pr-<n>` returns the Markdown to paste. `tools/verify/yv evidence publish` does all of this for a bundle. Check a draft before opening the PR with `tools/verify/yv pr visuals --body-file body.md`.
