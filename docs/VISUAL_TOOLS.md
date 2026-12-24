# Visual tools and design sub-sessions: build plan

Owner's ask (2026-12-05): "Claude is the only harness with design taste. Whenever I ask a session for a new design, it should suggest the Claude harness with a Claude Design artifact as a sub-session, and they should work together smoothly." And: built-in tools for diagrams, Excalidraw-like architecture boards, Mermaid, images ("our current one is shit"), todo lists and Markdown editing that agents can drive, on desktop and phone.

**Design (approved for Canvas, 2026-12-05):** Claude Design project [Crew: design sub-sessions + Canvas](https://claude.ai/artifact/7xj79wpQNNZuSrui555JzH). The frame sources are no longer in the repository; [the last commit that had them](https://github.com/giovaniif/crew/tree/2b821e46d007f1958e61b1a9ef22fcd61bce7f95/design/visual-tools) still shows them. Open a frame in Chromium (Playwright from `tools/verify/node_modules`) to see it. Screenshots of every frame are on the `verify-assets` branch, in [visual-tools-design/](https://github.com/giovaniif/crew/tree/9448452fb0fb543825b9df586a5a326a15e3b0bd/visual-tools-design) (on the server, also in `~/.local/share/crew-design/visual-tools-png/`). Desktop frames are 1440x900. iPhone frames are 390x844 and use the native app's look. Where this plan and a frame disagree, the plan wins; tell the owner what differed.

Decisions (the designer's picks in `Decide.dc.html`; the owner may still change them):
1. Both triggers: an automatic suggestion card when the agent is sure it is design work, plus "Design with Claude" in the composer's + menu.
2. Designs are reviewed inside Crew, with "Open in Claude Design" as a secondary link.
3. Boards are hand-drawn by default, with a toggle to clean.
4. Canvas placement A: an artifact opens as a workspace tab, and Expand switches to B (full width, chat in a side drawer).
5. Todo edits made during a turn queue for the next turn; "Send now" interrupts.
6. Default design account: the one last used for design in this repo, then the one with the most usage left. Every choice is visible and changeable before starting.

## Workstreams

The workstreams run in parallel, each as its own Crew session and branch, each shipping small PRs (not one giant PR). Every PR follows AGENTS.md: tests, a `tools/verify/yv` evidence bundle at both viewports, and a CHANGELOG line. Run every build or test through `heavy` (`~/.local/bin/heavy`): the server has 24 GB and three of you share it.

| | Who | Scope | Frames |
|---|---|---|---|
| W1 | Claude, Opus 5.5 | Design with Claude sub-sessions | D1, D1b, D2, D3, D3b, D4, D5 |
| W2 | Codex, GPT-6.2-Sol high, Ultrafast | Canvas core: artifact cards, workspace tab and Expand, todo, image viewer, Mermaid, Markdown editor | C0, C2, C3, C4, C5 |
| W3 | Codex, GPT-6.2-Sol high, Ultrafast | Architecture board, and the tools agents draw with | C1 (A and B) |

The native iPhone app (`apps/mobile/`) is phase 2: it starts after the web versions land. The web UI must already work at phone width (the `mobile` viewport in `yv`).

The iPhone Mermaid sheet follows C2 with a zoomable read-only diagram and a Source tab. It bundles the same pinned Pele renderer as the web app in a local `WKWebView` page. The web view can read only that page. Its content security policy permits the bundled scripts and styles by hash and the rendered SVG as a blob image. Network requests and navigation away from the page are blocked. Swift passes the Mermaid source as a string argument and installs no message handlers.

## Shared contract (W2 owns it; W1 and W3 build on it)

W2's **first PR** is small and lands first. It adds:
- **Artifact** in `apps/web/src/shared/api/protocol.ts` and yardd: `{ id, sessionId, kind: "board" | "mermaid" | "images" | "todo" | "markdown" | "design", title, updatedAt, turn?, source? }` plus the kind's data. It is announced by a new event `artifact` (create and update; the latest version wins, and earlier versions stay readable by turn for the version scrubber). Persisted under `<data dir>/artifacts/<sessionId>/<id>.json`, and served to a session only for its own artifacts, the same rule as widgets.
- **ArtifactCard** (the inline thread card from C0) and **ArtifactView** (the workspace tab with Expand to canvas mode, and the full-screen sheet on phones). Each kind registers a card body and a view in one registry file, so W1 and W3 add kinds without editing the core.
- **User edits back to the agent:** `artifact.edit { sessionId, id, patch }` saves the change. Changes reach the agent as a short context line on the next turn ("The user changed the board: moved X, added note Y"), or at once with "Send now".

Until that PR is on `main`, W1 and W3 build their parts as standalone modules (data model, yardd side, renderer, tests) and wire them into the card and view after rebasing.

## W1: Design with Claude

- **Turn on artifacts for design sessions.** The Agent SDK switches Claude Code's artifact tools off by default (`sdk_default_off`). `CLAUDE_CODE_ARTIFACT=1` in the sidecar's environment turns them on. Checked 2026-12-05 without a model turn (`initializationResult().commands`): with the variable, the `artifact-diagramming` and `artifact-capabilities` skills appear. The Work account (Claude Team) also gets `artifact-emulator`. Checked 2026-12-07 end to end with a real Codex parent (`gpt-5.6-luna`, effort `low`) and Claude scripted (`tools/verify/yv iso up --engines real --scripted-claude`): the tool offer, the D1 card, one frame, review at both viewports, Pick A and the hand-back, with the Codex turn stopped once the hand-back arrived. Not yet checked: a real Claude turn creating a Design project from the sidecar (no Claude turns outside the coordinator).
- **Sub-session:** a Claude session with `parent` set to the session that asked (the `parent` field already exists for hand-offs), plus `kind: "design"`. It shows nested under its parent in the sidebar, with the parent's folder and branch. The parent keeps working.
- **Suggestion:** a `crew` MCP tool, `design_with_claude { brief, screens, sizes, directions, files }`, offered to every non-Claude session (today they get only `request_connector`; follow its pattern of a card that waits for the user's click). The tool's description tells the agent to call it when the user asks for UI or visual design. It never starts anything by itself: it posts the D1 card. "Design with Claude" in the composer's + menu opens D2 directly.
- **Account (D1b):** list the host's Claude accounts (`accounts.json` plus Default) with plan, login, 5-hour and week usage, and design availability. Check availability with a no-turn `initializationResult()` under that account's `CLAUDE_CONFIG_DIR` with the flag set, cache it, and refresh it with the daily model read. Remember the choice per repo. The account cannot change mid-session (Crew's rule). Out of usage (D3b): "Continue on <other account>" starts a new sub-session from the brief, the comments and screenshots of the current frames. It is a fork, and the UI says so.
- **Links and frames:** pick up `https://claude.ai/artifact/<id>` from the Artifact tool's results and show it on the D3 card. For review inside Crew (D4), the design session's system prompt asks it to also write each frame's HTML to `<cwd>/.crew/design/<sessionId>/<frame>.html` (ignored by git). Crew lists them as a `design` artifact and renders them in the existing sandboxed HTML viewer (no host bridge). Keep revision rounds (R1, R2…) and comment pins anchored to a frame and a point.
- **Hand back (D5):** "Pick B" sends the parent a structured message: the link, the chosen frames (paths), and a short spec the design session writes on request (tokens, components, states, what to build). The sub-session's row shows "done · picked B".

## W2: Canvas core

Order of PRs: (1) the contract above with C0 cards, (2) todo, (3) image viewer, (4) Mermaid, (5) Markdown editor.
- **Todo (C4):** today Claude's `TodoWrite` shows only as "Updated tasks" (`packages/claude-sidecar/src/tools.ts`) and Codex's plan updates are not shown at all. Normalize both into one `todo` artifact per session (pending, in progress, done, blocked). Pin a progress line above the reply box while a turn runs.
- **Images (C3):** replace the image part of `FileView.tsx`. It includes a filmstrip of every image in the session (attachments, images the agent read or wrote, file links), zoom and pan, fit and 1:1, a compare slider, markup (arrow, box, pen, text), and "Send to <engine> with markup" (the result is attached as a PNG).
- **Mermaid (C2):** pan and zoom, live editable source, an error that keeps the source and points at the line, and "Open as board" (it hands the parsed graph to W3's board once that exists).
- **Markdown (C5):** Edit, Preview and Split; select text and "Ask the agent to rewrite"; the agent's edits shown as tracked changes, accepted or rejected per block. Saving writes the file through yardd. A new op only reads and writes inside the session's folder.

## W3: Architecture board

- **Agents write meaning, Crew does the layout.** Add `crew` MCP tools for every session: `board_create`, `board_update` (add, change and remove nodes, groups and edges, by id), `board_read`. A node has `{ id, label, kind?: service|store|client|queue|external|note, group?, note? }`; an edge has `{ from, to, label?, style?: solid|dashed }`. Layout is automatic and stable: nodes the user moved keep their position, and new nodes flow around them. Look at ELK (`elkjs`) or dagre for the layout; add one dependency at most, lazy-loaded.
- **Rendering:** hand-drawn by default (Rough.js style strokes, a handwritten label font) with a toggle to clean. Infinite canvas with pan and zoom, pinch on phones. Draw, sticky notes, drag. Presence ("Codex is adding 3 nodes"). The last turn's changes are highlighted (new nodes green, changed amber). A version scrubber per turn. Select, then "Ask the agent about this".
- **Excalidraw:** export to `.excalidraw` (and import if cheap), so a board can still go to the self-hosted ExcaliDash. The board's own format is the semantic graph plus user positions, never raw Excalidraw JSON from agents.
- **The output must be readable.** The real test is Crew's own architecture from C1: an agent describes it through the tools, and the board must look as clean as the frame without any hand fixing.
