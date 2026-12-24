<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/crew-icon-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/crew-icon-light.svg">
  <img alt="Crew" src="docs/screenshots/crew-icon-light.svg" width="80" height="80">
</picture>

<h1>Crew</h1>

<p><strong>One command center for every coding agent you run.</strong></p>

<p>
  Run <strong>Claude Code</strong>, <strong>Codex</strong>, <strong>OpenCode</strong>, <strong>Grok</strong>, <strong>Gemini</strong>, and <strong>Antigravity</strong> side by side —<br>
  on your Mac, Linux servers, browser, and iPhone — using the CLIs and subscriptions you already own.
</p>

<p>
  <a href="https://github.com/giovaniif/crew/releases/latest"><img src="https://img.shields.io/github/v/release/giovaniif/crew?style=flat-square&label=release&color=18181b" alt="Latest release"></a>
  <a href="https://github.com/giovaniif/crew/releases/latest/download/Crew.dmg"><img src="https://img.shields.io/badge/macOS-Apple%20Silicon-18181b?style=flat-square&logo=apple&logoColor=white" alt="macOS Apple Silicon"></a>
  <a href="docs/remote-hosts.md"><img src="https://img.shields.io/badge/Linux-x64%20%7C%20arm64-18181b?style=flat-square&logo=linux&logoColor=white" alt="Linux x64 and arm64"></a>
  <a href="https://testflight.apple.com/join/BygX29JY"><img src="https://img.shields.io/badge/iOS%2026-TestFlight-0a84ff?style=flat-square&logo=apple&logoColor=white" alt="iOS 26 TestFlight"></a>
  <a href="docs/web.md"><img src="https://img.shields.io/badge/Docker-GHCR-18181b?style=flat-square&logo=docker&logoColor=white" alt="Docker image"></a>
</p>

<p>
  <a href="https://github.com/giovaniif/crew/releases/latest/download/Crew.dmg"><b>Download for macOS</b></a>
  &nbsp;·&nbsp;
  <a href="https://testflight.apple.com/join/BygX29JY"><b>iOS TestFlight Beta</b></a>
  &nbsp;·&nbsp;
  <a href="docs/remote-hosts.md"><b>Run on a Server</b></a>
  &nbsp;·&nbsp;
  <a href="docs/web.md"><b>Self-Host Web</b></a>
  &nbsp;·&nbsp;
  <a href="#architecture"><b>Architecture</b></a>
</p>

<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/hero-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/hero-light.png">
  <img alt="Crew desktop workspace showing Mates in the sidebar, a Codex session fixing a flaky retry test with inline diffs, an integrated terminal, live engine usage meters, and connected local and remote hosts" src="docs/screenshots/hero-light.png" width="100%">
</picture>

</div>

<br>

## Why Crew

Most coding agents trap you in separate terminals, mismatched TUIs, and fragile SSH windows. **Crew** puts every harness, server, worktree, teammate, and visual tool behind one fast, local-first Rust daemon — with zero API keys stored and nothing leaving your machines except what your CLIs already send.

<table>
  <tr>
    <td width="33.3%" valign="top">
      <strong>Six engines, one native thread</strong><br><br>
      Claude Code, Codex, OpenCode, Grok, Gemini, and Antigravity all normalize into one clean timeline: streamed reasoning, folded tool runs, inline diffs, and question cards. Switch models mid-session or hand off across engines and hosts with an automatic context summary.
    </td>
    <td width="33.3%" valign="top">
      <strong>Git worktree per session</strong><br><br>
      Every repo session spins up its own branch and worktree so parallel agents never clobber each other or your working tree. Inspect diffs, open a PTY terminal, track subagents and processes, or jump into side-by-side PR <strong>Review</strong>.
    </td>
    <td width="33.3%" valign="top">
      <strong>Autonomous Mates &amp; Slack</strong><br><br>
      Create persistent AI teammates with memory, animated 3D faces, and their own Slack apps. Mates watch channels, triage alerts, message each other, reply in threads as themselves, and DM you with one-tap approvals when they need a human.
    </td>
  </tr>
  <tr>
    <td width="33.3%" valign="top">
      <strong>Canvas &amp; Design with Claude</strong><br><br>
      Move past walls of text. Agents build interactive hand-drawn architecture boards (with Excalidraw export), Mermaid diagrams, editable Markdown, checklists, and annotated image galleries — or spin up <strong>Design with Claude</strong> sub-sessions with pinned frame comments.
    </td>
    <td width="33.3%" valign="top">
      <strong>Your servers, zero open ports</strong><br><br>
      Add any SSH box and Crew installs itself in one click over an auto-reconnecting <code>ssh -L</code> tunnel. Remote sessions keep running when your laptop sleeps, and a keeper process keeps active turns and terminals alive across Crew updates.
    </td>
    <td width="33.3%" valign="top">
      <strong>Usage bar, guard rails &amp; voice</strong><br><br>
      Track 5-hour and weekly limits across multiple accounts in one bottom bar — and spend Claude or Codex limit resets in one click. Host telemetry queues work under memory/CPU pressure, and local <code>whisper.cpp</code> powers private voice dictation.
    </td>
  </tr>
</table>

<br>

## Interactive Canvas & Visual Tools

Coding is not just text. Crew gives every engine first-class visual tools right beside the conversation — or expanded to a full-width Canvas with chat in a side drawer:

- **Architecture Boards** — Agents call `board_create` / `board_update` with semantic nodes and edges; Crew handles automatic layout, hand-drawn **Sketch** or **Clean** rendering, sticky notes, turn-by-turn history, and one-click `.excalidraw` export.
- **Mermaid & Markdown** — Live preview and source editing for Mermaid (including converting diagrams straight into editable boards), plus split Markdown editing where you highlight text and ask the agent to rewrite with tracked paragraph diffs.
- **Image Gallery & Markup** — Filmstrip browser, side-by-side compare slider, and drawing markup that flattens to PNG and sends straight back to the agent.
- **Design with Claude** — Launch a dedicated Claude Design sub-session from any prompt, review desktop and iPhone frames in rounds, pin feedback directly onto frames, and hand the chosen spec back to your coding session.

<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/canvas-board-dark.png">
    <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/canvas-board-light.png">
    <img alt="Crew Canvas showing an agent-drawn interactive Sketch architecture board alongside the conversation and artifact card" src="docs/screenshots/canvas-board-light.png" width="100%">
  </picture>
</div>

<br>

## Built for Real Engineering Workflows

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/screenshots/claude-session.png" alt="Claude Code session adding token-bucket API rate limiting with inline diffs">
      <br>
      <strong>Identical UX across every harness</strong><br>
      <sub>Claude Code, Codex, OpenCode, Grok, Gemini, and Antigravity share the exact same diffs, folded steps, quote-to-comment replies, and live usage bar.</sub>
    </td>
    <td width="50%" valign="top">
      <img src="docs/screenshots/approval.png" alt="Session waiting for inline command approval with Allow once, Always allow, and Deny buttons">
      <br>
      <strong>Inline approvals &amp; permission modes</strong><br>
      <sub>Switch between <em>Ask first</em>, <em>Accept edits</em>, <em>Plan only</em>, and <em>Full access</em> anytime — and triage every pending command, question, or Slack request from one Approvals inbox.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/screenshots/hosts.png" alt="Hosts dashboard showing This Mac, remote build-box telemetry, and the iPhone TestFlight QR pairing card">
      <br>
      <strong>Fleet telemetry &amp; instant iPhone pairing</strong><br>
      <sub>See CPU, memory, disk, overload history, and per-account logins across every machine. Pair your iPhone in one camera scan over your tailnet.</sub>
    </td>
    <td width="50%" valign="top">
      <img src="docs/screenshots/new-session.png" alt="Focused New session composer with model, account, effort, permission, host, folder, and worktree pickers">
      <br>
      <strong>Focused launcher &amp; scheduled Automations</strong><br>
      <sub>Pick host, repo, branch, worktree, engine, account, and effort from one clean prompt — or schedule recurring prompts on fresh worktrees with active hours and usage caps.</sub>
    </td>
  </tr>
</table>

<br>

## Native iPhone & iPad App (iOS 26)

Crew ships a ground-up **SwiftUI app with Liquid Glass** for iPhone and iPad. It connects directly to your private HTTPS Crew host over Tailscale — no third-party relay, no push server, and no credentials stored on the phone.

- **Mates-first home** with live 3D status faces, `Needs you` priority grouping, and swipe-to-pin/archive.
- **Native Voice Mode** powered by on-device Apple speech recognition with echo cancellation — talk over an answer to interrupt, hands-free.
- **Full native Workspace & Canvas**: inspect diffs, review PRs, run real shells (SwiftTerm), manage processes, pan/zoom Sketch boards, edit Markdown and checklists, and mark up images.

<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/mobile-dark.png">
    <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/mobile-light.png">
    <img alt="Crew native iOS 26 Liquid Glass app showing the Mates-first home screen, live native Voice Mode, and interactive Canvas architecture board" src="docs/screenshots/mobile-light.png" width="100%">
  </picture>
  <br>
  <a href="https://testflight.apple.com/join/BygX29JY"><b>Join the public TestFlight beta →</b></a>
  &nbsp;·&nbsp;
  <a href="apps/mobile/README.md">iOS setup &amp; build guide</a>
</div>

<br>

## Supported Engines

Crew drives the CLIs installed on each host using their own logins. Add multiple accounts per engine (e.g. personal + work subscriptions) on the **Hosts** page — each keeps isolated credentials, threads, and quota tracking.

| Engine | CLI / Install | Protocol | Multi-Account | Usage Bar & Resets | Mid-Turn Steer |
| :--- | :--- | :--- | :---: | :--- | :---: |
| **Claude Code** | [`claude`](https://docs.anthropic.com/en/docs/claude-code) | Agent SDK sidecar (`yard-claude`, Bun) | ✓ | 5h, weekly, per-model &amp; 1-click resets | ✓ |
| **Codex** | [`codex`](https://github.com/openai/codex) | `codex app-server` (JSON-RPC) | ✓ | 5h, weekly &amp; reset credits | ✓ |
| **Antigravity** | [`agy`](https://antigravity.google/cli/install.sh) | `agy acp` (ACP / stdio) | ✓ | 5h &amp; weekly per model group (`agy usage`) | Queued |
| **OpenCode** | [`opencode`](https://opencode.ai) | `opencode acp` (ACP / stdio) | ✓ | OpenCode Go 5h, weekly &amp; monthly | Queued |
| **Grok** | `@xai-official/grok` | `grok agent stdio` (ACP / stdio) | ✓ | Billing period credit allowance | Queued |
| **Gemini** | [`@google/gemini-cli`](https://github.com/google-gemini/gemini-cli) | `gemini --acp` (ACP / stdio) | ✓ | — | Queued |

> [!TIP]
> **Unified Connectors:** Sign in to MCP / OAuth connectors once on the **Connectors** page and grant them per Mate or Automation. Crew automatically bridges connector tokens to ACP engines (`OpenCode`, `Grok`, `Gemini`, `Antigravity`) too — and agents can request a connector inline with a one-click approval card.

<br>

## Quick Start

### 1. macOS App (Apple Silicon)

1. Install whichever agent CLIs you already use (and sign in once in your terminal or later from **Hosts**):
   ```bash
   # Pick any combination you use:
   npm i -g @anthropic-ai/claude-code   # Claude Code
   npm i -g @openai/codex               # Codex
   curl -fsSL https://antigravity.google/cli/install.sh | bash  # Antigravity
   npm i -g opencode-ai                 # OpenCode
   npm i -g @xai-official/grok          # Grok CLI
   npm i -g @google/gemini-cli          # Gemini CLI
   ```
2. Download the signed & notarized **[Crew.dmg](https://github.com/giovaniif/crew/releases/latest/download/Crew.dmg)** and drag **Crew** to `/Applications`.
3. Open Crew, pick a folder, and send your first task. Closing the window leaves `yardd` and your sessions running in the background; app updates install silently in place and keep running turns alive.

### 2. Add a Remote Linux Server (`x64` / `arm64`)

Open **Hosts → Add host**, enter `you@your-server` (SSH key or Tailscale SSH), and click **Install Crew**.

Or install directly on any Linux host:

```bash
curl -fsSL https://raw.githubusercontent.com/giovaniif/crew/main/scripts/remote-install.sh | bash -s -- 47717
```

This installs `yardd` as a lingering `systemd --user` service, sets up local `whisper.cpp` voice transcription, and keeps your Mates and sessions online 24/7 while your laptop sleeps. See **[docs/remote-hosts.md](docs/remote-hosts.md)**.

### 3. Self-Host the Web App (Docker / Coolify)

```bash
YARD_ALLOW_ORIGIN=http://localhost:47717 docker compose up -d
```

Pulls `ghcr.io/giovaniif/crew:latest` with `yardd`, the web UI, `yard-claude`, `codex`, `claude`, `gh`, and `git` pre-bundled. Full Coolify & Docker setup in **[docs/web.md](docs/web.md)**.

> [!IMPORTANT]
> **Private network only:** Crew has no built-in login screen — anyone who can reach the web UI can run commands as the host user with your CLI logins. Always keep web deployments behind Tailscale, a VPN, or a trusted LAN, never on a public port.

### 4. Build from Source

Requires Rust, Bun, and git:

```bash
bun run setup
bun run --filter @crew/web build
YARD_PORT=47790 YARD_DATA_DIR=/tmp/crew-dev cargo run -p yardd
```

Open `http://127.0.0.1:47790`. Full development, hot-reload, test suite, and macOS packaging docs live in **[CONTRIBUTING.md](CONTRIBUTING.md)**.

<br>

## Architecture

```mermaid
flowchart LR
    subgraph Clients["Clients"]
        MAC["Mac App (Tauri v2)"]
        WEB["Web UI (React + Vite)"]
        IOS["iPhone & iPad (SwiftUI)"]
    end

    subgraph Daemon["Local or Server Host"]
        YARDD["yardd (Rust · 127.0.0.1:47717)"]
        SQLITE[("SQLite Event Log")]
        WT["Git Worktrees & Artifacts"]
        KEEPER["Keeper (Zero-Downtime Updates)"]
        WHISPER["Local Whisper (Voice)"]
    end

    subgraph Engines["Normalized Engine Drivers"]
        CLAUDE["yard-claude (Agent SDK · Bun)"]
        CODEX["codex app-server (JSON-RPC)"]
        ACP["ACP Driver (Antigravity · OpenCode · Grok · Gemini)"]
    end

    subgraph Fleet["Network & Integrations"]
        REMOTE["Remote yardd (ssh -N -L · Tailscale)"]
        SLACK["Mates' Slack Apps & Socket Mode"]
        MCP["Unified MCP / OAuth Connectors"]
    end

    MAC & WEB & IOS -->|WebSocket · Strict Origin| YARDD
    YARDD --> SQLITE & WT & WHISPER
    YARDD --> KEEPER
    KEEPER --> CLAUDE & CODEX & ACP
    YARDD <--> REMOTE
    YARDD <--> SLACK & MCP
```

- **Crash-proof & upgrade-proof:** `yardd` writes every normalized event to SQLite (`~/.yard/yard.db`), while a lightweight **keeper** process owns active engines and PTY terminals so upgrading or restarting `yardd` never kills turns in flight.
- **Security by construction:** `yardd` binds strictly to `127.0.0.1` by default, enforces exact WebSocket `Origin` allowlists (never trusting `Host`), tunnels remote hosts exclusively over `ssh -N -L`, and renders all untrusted agent output strictly as React/SwiftUI elements — never raw HTML.
- **Idle resource cleanup:** Finished sessions release their engine and MCP connections after 5 quiet minutes and resume seamlessly on the next message.

<details>
<summary><strong>Power-user shortcuts &amp; documentation index</strong></summary>

<br>

**Keyboard shortcuts**

| Shortcut | Action |
| :--- | :--- |
| `⌘K` / `Ctrl+K` | Command palette — pending approvals and unread replies appear first |
| `⌘[` / `⌘]` | Navigate back and forward across sessions, mates, and pages (`Ctrl+[` / `Ctrl+]` on Linux) |
| `@Mate` in any composer | Route a message directly to a Mate |
| Select text → **Comment** | Quote specific spans of an agent's answer with numbered inline comments |
| Drag a session into chat | Link or hand off work across sessions, engines, and hosts |

**Documentation**

| Guide | What's inside |
| :--- | :--- |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Full protocol, engine drivers, keeper lifecycle, security model, and trade-offs |
| [docs/VISUAL_TOOLS.md](docs/VISUAL_TOOLS.md) | Canvas artifact contract, Architecture boards, and Design with Claude |
| [docs/remote-hosts.md](docs/remote-hosts.md) | SSH host setup, Tailscale, reverse-proxy mode, and local Whisper voice |
| [docs/web.md](docs/web.md) | Coolify & Docker Compose deployment and container configuration |
| [apps/mobile/README.md](apps/mobile/README.md) | Native iOS 26 / iPadOS app architecture, voice pipeline, and Xcode builds |
| [docs/VERIFICATION.md](docs/VERIFICATION.md) | Isolated verification CLI (`tools/verify/yv`), feature maps, and evidence bundles |
| [CHANGELOG.md](CHANGELOG.md) | Release history and what shipped in every version |
| [PRIVACY.md](PRIVACY.md) | Zero-telemetry, zero-cloud privacy policy |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Building from source, running tests with scripted engines, and releasing |

</details>

<br>

## Status & Contributing

Crew moves fast and runs daily on Apple Silicon Macs, Linux servers (`x64` / `arm64`), and iOS 26. It is local-first with zero telemetry, zero analytics, and zero Crew cloud accounts ([PRIVACY.md](PRIVACY.md)).

> [!NOTE]
> The Claude Code driver runs on the Claude Agent SDK with your own CLI login, which fits personal use. If you build a hosted multi-user product on top of it, review Anthropic's terms for the Agent SDK first.

Bug reports, ideas, and pull requests are welcome — every test in the repo runs locally with scripted engines and requires no accounts or API spend. See **[CONTRIBUTING.md](CONTRIBUTING.md)** to get started.

## License

[Apache-2.0](LICENSE). Copyright 2026 Giovani Farias.

It covers the code in this repository. Dependencies keep their own licenses. Two of them ship with Crew: the Claude Agent SDK, under [Anthropic's terms](https://code.claude.com/docs/en/legal-and-compliance), and the Kalam font, under the SIL Open Font License.
