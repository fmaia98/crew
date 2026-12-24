# Navigation

Command-K opens a searchable session and page palette. On macOS, Settings and
Import live in the Crew app menu; browsers retain their sidebar rows.

## Setup

```sh
yv iso up
yv iso seed
```

## Cleanup

```sh
yv iso down
```

## Recipes

### slack-for-mates

Viewports: both
By default Slack setup goes through the mates. Bot tool permissions stay accessible.

```sh
for vp in desktop mobile; do
  yv drive connectors --viewport "$vp" --steps '[{"expect":"role:heading:Connectors"},{"expect":"css:.slack-card","text":"Who can request tool use"},{"expect":"css:.slack-card","text":"Slack for mates"},{"expect":"role:button:Connect Slack","count":0},{"shot":"bot-permissions"},{"click":"css:.slack-card button.manage-mates"},{"expect":"role:heading:Mates"}]'
done
```

### compact-conversation-menu

Viewports: both
The New conversation options menu fits its three actions with compact
spacing on desktop and full touch targets on mobile.

```sh
STEPS='[{"click":"role:button:New conversation options"},{"expect":"role:menuitem:New Slack DM","count":0},{"expect":"css:.choice-menu [role=menuitem]","count":3},{"expect":"role:menuitem:New mate"},{"expect":"role:menuitem:Manage mates"},{"expect":"role:menuitem:Archived sessions"},{"shot":"conversation-menu"},{"eval":"(() => { const menu = document.querySelector(\"[aria-label=\\\"New conversation options\\\"][role=dialog]\"); const box = menu.getBoundingClientRect(); const mobile = innerWidth < 700; return box.width <= (mobile ? innerWidth - 16 : 220) && box.height <= (mobile ? 150 : 120) && (!mobile || [...menu.querySelectorAll(\"button\")].every(b => b.offsetHeight >= 44)); })()","equals":true},{"press":"Escape"},{"expect":"role:dialog:New conversation options","count":0}]'
yv drive new --viewport desktop --steps "$STEPS"
yv drive new --viewport mobile --steps "[{\"click\":\"role:button:Open sessions\"},${STEPS#\[}"
```

### command-k-navigation

Viewports: both
Open from the composer, search sessions and pages, select with arrows and Enter,
and dismiss an empty search with Escape while restoring focus.

```sh
yv drive 'session:{{sid_echo}}' --steps '[{"click":"label:Message"},{"fill":"label:Message","value":"TEST-unsent navigation draft"},{"press":"Meta+k"},{"expect":"role:dialog:Go to session or page"},{"expect":"role:combobox:Search sessions, pages and Slack"},{"eval":"window.__firstOption = document.querySelector(\"[role=option][aria-selected=true]\").id; true","equals":true},{"press":"ArrowDown"},{"eval":"document.querySelector(\"[role=option][aria-selected=true]\").id !== window.__firstOption","equals":true},{"press":"ArrowUp"},{"press":"Tab"},{"eval":"document.activeElement.getAttribute(\"aria-label\")","equals":"Close"},{"press":"Tab"},{"eval":"document.activeElement.getAttribute(\"role\")","equals":"combobox"},{"press":"Escape"},{"eval":"document.activeElement.getAttribute(\"aria-label\")","equals":"Message"},{"expect":"label:Message","value":"TEST-unsent navigation draft"},{"press":"Meta+k"},{"shot":"palette"},{"fill":"role:combobox:Search sessions, pages and Slack","value":"TEST-hello from Claude"},{"expect":"role:option","count":1},{"press":"Enter"},{"expect":"css:.thread","text":"Echo: TEST-hello from Claude"},{"press":"Meta+k"},{"fill":"role:combobox:Search sessions, pages and Slack","value":"settings"},{"press":"Enter"},{"expect":"role:heading:Settings"},{"press":"Meta+k"},{"fill":"role:combobox:Search sessions, pages and Slack","value":"connectors"},{"press":"Enter"},{"expect":"role:heading:Connectors"},{"press":"Meta+k"},{"fill":"role:combobox:Search sessions, pages and Slack","value":"automations"},{"press":"Enter"},{"expect":"role:heading:Automations"},{"press":"Meta+k"},{"fill":"role:combobox:Search sessions, pages and Slack","value":"no-such-destination-xyz"},{"expect":"role:status","text":"No results."},{"shot":"empty"},{"press":"Escape"},{"expect":"role:dialog:Go to session or page","visible":false}]'
```

### command-k-prioritizes-attention

Viewports: both
The empty palette puts pending approvals first and unseen answers before recent
sessions. A conversation whose answer was already seen stays under Sessions.

```sh
yv drive new --steps '[
  {"eval":"localStorage.setItem(\"yard.seen.since\", \"1\"); localStorage.setItem(\"yard.seen\", JSON.stringify({\"{{sid_echo}}\": Date.now()})); true","equals":true},
  {"reload":true},
  {"press":"Meta+k"},
  {"expect":{"css":".navigation-results .list-head","exact":true,"hasText":"Needs attention"}},
  {"expect":{"css":".navigation-option[aria-selected=true]","hasText":"TEST-run the migration"}},
  {"expect":{"css":".navigation-results .list-head","exact":true,"hasText":"Answered"}},
  {"eval":"[...document.querySelectorAll(\".navigation-results .list-head\")].map(h => h.textContent).slice(0, 3)","equals":["Needs attention","Answered","Sessions"]},
  {"eval":"(() => { let group; for (const el of document.querySelector(\".navigation-results\").children) { group = el.querySelector(\".list-head\")?.textContent ?? group; if (el.querySelector(\".navigation-title\").textContent === \"TEST-say hello\") return group; } })()","equals":"Sessions"},
  {"shot":"command-k-attention"}
]'
```

### unread-button-scrolls-to-first-offscreen-reply

Viewports: both
Unread replies have a shortcut below the scrolling sidebar when a reply is
off screen. Constrain the list height in both viewports to exercise the same
overflow condition on a large desktop window.

```sh
STEPS='[
  {"eval":"localStorage.setItem(\"yard.seen.since\", \"1\"); true","equals":true},
  {"reload":true}
]'
CHECK='[
  {"eval":"document.querySelector(\".session-list\").style.maxHeight = \"100px\"; true","equals":true},
  {"expect":"css:.unread-pill-bottom","text":"Unread","inViewport":true},
  {"shot":"unread-shortcut"},
  {"click":"css:.unread-pill-bottom"},
  {"eval":"(async () => { const list = document.querySelector(\".session-list\"); for (let i = 0; i < 60 && list.scrollTop === 0; i++) await new Promise(requestAnimationFrame); return list.scrollTop > 0; })()","equals":true}
]'
yv drive new --viewport desktop --steps "$(jq -nc --argjson steps "$STEPS" --argjson check "$CHECK" '$steps + $check')"
yv drive new --viewport mobile --steps "$(jq -nc --argjson steps "$STEPS" --argjson check "$CHECK" '$steps + [{"click":"role:button:Open sessions"}] + $check')"
```

### command-k-finds-agents

Viewports: both
The palette lists Mates, and Switchy's old name
still finds it (Switchy's page became the Mates page).

```sh
yv drive new --steps '[{"press":"Meta+k"},{"expect":"role:dialog:Go to session or page"},{"fill":"role:combobox:Search sessions, pages and Slack","value":"Switchy"},{"expect":{"css":".navigation-option","hasText":"Mates"}},{"shot":"agents-search"},{"press":"Enter"},{"expect":"role:heading:Mates"}]'
```

### command-k-rows-name-repo-and-branch

Viewports: both
A worktree session's row in the palette names its repository and branch
("Codex · iso-host · TEST-demo-app · yard/edit-…"), not the full worktree path
under yardd's data dir, which cut off before the branch (#212). Its path still
matches a search.

```sh
yv drive new --steps '[{"press":"Meta+k"},{"expect":"role:dialog:Go to session or page"},{"fill":"role:combobox:Search sessions, pages and Slack","value":"TEST-fix the greeting"},{"expect":{"css":".navigation-option","hasText":"TEST-fix the greeting"}},{"eval":"/^Codex · iso-host · TEST-demo-app · yard\\/edit-test-fix-the-greeting-[0-9a-f]+$/.test(document.querySelector(\".navigation-option .navigation-detail\").textContent)","equals":true},{"shot":"repo-and-branch"},{"fill":"role:combobox:Search sessions, pages and Slack","value":"wt/TEST-demo-app/yard-edit"},{"expect":{"css":".navigation-option","hasText":"TEST-fix the greeting"}}]'
```

### recent-list-skips-automation-runs

Viewports: both
Finished automation runs are archived and live on the Automations page. Nine
of them, newer than every conversation, must not push the sidebar's sessions
out of the empty palette; searching still finds a run.

```sh
yv api '{"op":"automation.save","automation":{"name":"TEST-Nav runs","prompt":"TEST-say hello","cwd":"{{repo}}","engine":"codex","model":"fake-fast","effort":"low","permission":"ask","schedule":{"kind":"daily","time":"09:30"}}}' --wait '{"op":"automation.saved"}' --save nav_auto=automation.id
for i in 1 2 3 4 5 6 7 8 9; do yv api '{"op":"automation.run","id":"{{nav_auto}}","force":true}' --wait '{"op":"event","event":{"type":"turn_completed"}}'; done
yv state --expect '{"sessions":[{"title":"~TEST-Nav runs · ","archived":true}]}'
yv drive new --steps '[{"press":"Meta+k"},{"expect":"role:dialog:Go to session or page"},{"expect":{"css":".navigation-option","hasText":"TEST-say hello"}},{"expect":{"css":".navigation-option","hasText":"TEST-hello from Claude"}},{"expect":{"css":".navigation-option","hasText":"TEST-Nav runs"},"visible":false},{"shot":"recent"},{"fill":"role:combobox:Search sessions, pages and Slack","value":"TEST-Nav runs"},{"expect":{"css":".navigation-option","hasText":"TEST-Nav runs"}},{"shot":"search-finds-runs"}]'
```

### selection-survives-a-re-sort

Viewports: both
The empty palette lists sessions by recency, so a turn starting elsewhere
re-sorts it while it is open. The highlighted session must stay highlighted,
and Enter must open it, not whichever session slid into its row (#485). Each viewport messages a session below the highlighted row. Its new answer moves it to the Answered group.

```sh
for vp in desktop:sid_fail mobile:sid_think; do
  sid=$(v ${vp#*:}); vp=${vp%%:*}
  title=$(yv state | python3 -c 'import json,sys; print(next(s["title"] for s in json.load(sys.stdin)["sessions"] if s["id"]==sys.argv[1]))' "$sid")
  (sleep 8; yv api '{"op":"session.send","sessionId":"'$sid'","text":"TEST-nav re-sort '$vp'"}' --wait '{"op":"event","event":{"type":"turn_completed"}}') &
  yv drive new --viewport $vp --steps '[{"press":"Meta+k"},{"expect":"role:dialog:Go to session or page"},{"press":"ArrowDown"},{"eval":"window.__picked = document.querySelector(\"[role=option][aria-selected=true] .navigation-title\").textContent; const t = [...document.querySelectorAll(\".navigation-option .navigation-title\")].map((e) => e.textContent); t.indexOf(\"'"$title"'\") > 1","equals":true},{"shot":"picked"},{"wait":12000},{"eval":"[...document.querySelectorAll(\".navigation-results .list-head\")].find(el => el.textContent === \"Answered\").nextElementSibling.querySelector(\".navigation-title\").textContent","equals":"'"$title"'"},{"shot":"after-re-sort"},{"eval":"document.querySelector(\"[role=option][aria-selected=true] .navigation-title\").textContent === window.__picked","equals":true},{"press":"Enter"},{"wait":"css:.thread"},{"eval":"document.querySelector(\".session-row.active .session-title\").textContent === window.__picked","equals":true}]'
  wait
done
```

### the-palette-row-is-the-drawer-s

Viewports: both
A wide window's sidebar is the mates and the sessions alone: no search row, and
⌘K (Ctrl K off Apple platforms) opens the palette from the keyboard. The drawer
keeps the row, because a touch phone has no key to press; there it shows no
shortcut hint. (Patrol finding #536 kept the hint off a phone; this round took
the row off the wide sidebar.)

```sh
yv drive new --viewport desktop --steps '[{"expect":"css:.command-button","visible":false},{"press":"Meta+k"},{"expect":"role:dialog:Go to session or page"},{"expect":"role:combobox:Search sessions, pages and Slack"},{"shot":"palette-from-the-key"},{"press":"Escape"},{"expect":"role:dialog:Go to session or page","visible":false}]'
yv drive new --viewport mobile --steps '[{"click":"role:button:Open sessions"},{"expect":"role:button:Go to session or page"},{"expect":"css:.command-button kbd","visible":false},{"shot":"no-hint-mobile"},{"click":"role:button:Go to session or page"},{"expect":"role:dialog:Go to session or page"}]'
```

### back-and-forward-live-in-the-page-bar

Viewports: both
Back and forward are in each page's bar, beside the sessions button, on a narrow
window whose sidebar is a drawer. A wide window's sidebar has no arrows: its
heading keeps the name and the collapse button, and ⌘[ / ⌘] walk the history.
A collapsed sidebar's rail holds the button that brings it back, at the left,
and no arrows (see collapsed-rail-keeps-places-and-people for the rest of it).

```sh
yv drive 'session:{{sid_echo}}' --viewport desktop --steps '[{"expect":"css:.sidebar-heading [aria-label=\"Go back\"]","count":0},{"expect":"css:.sidebar-heading [aria-label=\"Go forward\"]","count":0},{"expect":"css:.main > .history-controls","count":0},{"eval":"Math.round(document.querySelector(\".main .bar\").getBoundingClientRect().top) === 0","equals":true},{"shot":"no-arrows-desktop"},{"click":"role:button:Collapse sessions sidebar"},{"expect":"role:button:Expand sessions sidebar"},{"expect":"css:.sidebar-rail [aria-label=\"Go back\"]","count":0},{"eval":"(() => { const rail = document.querySelector(\".sidebar-rail\").getBoundingClientRect(); const button = document.querySelector(\".sidebar-rail button\").getBoundingClientRect(); return button.left - rail.left <= 12; })()","equals":true},{"shot":"arrows-collapsed"},{"click":"role:button:Expand sessions sidebar"},{"expect":{"css":".sidebar-heading .brand"},"text":"Crew"}]'
yv drive 'session:{{sid_echo}}' --viewport mobile --steps '[{"expect":{"css":".bar-lead [aria-label=\"Go back\"]"},"visible":true},{"expect":{"css":".bar-lead [aria-label=\"Go forward\"]"},"visible":true},{"expect":"css:.main > .history-controls","count":0},{"eval":"Math.round(document.querySelector(\".main .bar\").getBoundingClientRect().top) === 0","equals":true},{"shot":"arrows-mobile"}]'
```

### collapsed-rail-keeps-places-and-people

Viewports: desktop
Collapsing the sidebar folds it to a column of icons, not an empty strip: New
session, Approvals with its count, Automations, Connectors, then each mate's
face and each session's engine with its mark, all lined up under the expand
button. Each opens its page, and the session being shown is marked active. In
the Mac app's overlay the rail keeps the same narrow column (narrower than the
window controls) and the page header's content starts clear of them.

```sh
yv api '{"op":"agent.save","agent":{"name":"TEST-Rail","engine":"codex","model":"fake-fast","effort":"low","face":"wink","color":"green"}}' --wait '{"op":"agent.saved"}' --save rail_mate=agent.id
yv drive 'session:{{sid_echo}}' --viewport desktop --steps '[{"click":"role:button:Collapse sessions sidebar"},{"expect":"role:button:Expand sessions sidebar"},{"expect":{"css":".sidebar-rail [aria-label=\"New session\"]"},"visible":true},{"expect":{"css":".sidebar-rail [aria-label^=\"Approvals · \"] .rail-count"},"visible":true},{"expect":{"css":".sidebar-rail [aria-label=\"Automations\"]"},"visible":true},{"expect":{"css":".sidebar-rail [aria-label=\"Connectors\"]"},"visible":true},{"expect":{"css":".sidebar-rail [role=group][aria-label=Mates] .rail-face[aria-label^=\"TEST-Rail\"] .agent-avatar"},"visible":true},{"expect":{"css":".sidebar-rail [role=group][aria-label=Sessions] .rail-item.active[aria-label^=\"TEST-say hello\"]"},"visible":true},{"eval":"(() => { const items = [...document.querySelectorAll(\".sidebar-rail .rail-item\")]; const expand = document.querySelector(\".sidebar-rail .rail-expand\").getBoundingClientRect(); const mid = expand.left + expand.width / 2; return items.length >= 6 && items.every((b) => Math.abs(b.getBoundingClientRect().left + b.getBoundingClientRect().width / 2 - mid) <= 1); })()","equals":true},{"shot":"rail-collapsed"},{"click":{"css":".sidebar-rail .rail-face[aria-label^=\"TEST-Rail\"]"}},{"expect":{"css":".sidebar-rail .rail-face.active[aria-label^=\"TEST-Rail\"]"}},{"click":{"css":".sidebar-rail [aria-label=\"Automations\"]"}},{"expect":"role:heading:Automations"},{"click":{"css":".sidebar-rail [aria-label=\"New session\"]"}},{"expect":{"css":".sidebar-rail .rail-item.active[aria-label=\"New session\"]"}},{"eval":"(() => { document.documentElement.classList.add(\"mac-overlay\"); return true; })()","equals":true},{"eval":"(() => { const rail = document.querySelector(\".sidebar-rail\").getBoundingClientRect(); const expand = document.querySelector(\".sidebar-rail .rail-expand\").getBoundingClientRect(); const first = document.querySelector(\".sidebar-rail .rail-item\").getBoundingClientRect(); const content = [...document.querySelector(\".main .bar\").children].find((e) => e.getBoundingClientRect().width > 0).getBoundingClientRect(); return rail.width <= 56 && Math.abs(first.left + first.width / 2 - (expand.left + expand.width / 2)) <= 1 && content.left >= 80; })()","equals":true},{"shot":"rail-mac-overlay"}]'
yv api '{"op":"agent.delete","id":"{{rail_mate}}"}'
```

### palette-keyboard-hints-only-with-a-keyboard

Viewports: both
The Go to palette's footer ("↑ ↓ to navigate", "Enter to open") and its
close button's "Esc" name keys. Where there is a keyboard they stay. On a touch
phone there is no key to press, so the footer is gone, the close button reads
Cancel, and tapping it closes the palette. (Patrol finding #538, a verifier
note on #537.)

```sh
yv drive new --viewport desktop --steps '[{"press":"Meta+k"},{"expect":"role:dialog:Go to session or page"},{"expect":"css:.navigation-footer","text":"Enter to open"},{"eval":"document.querySelector(\".navigation-palette button[aria-label=Close]\").innerText.trim()","equals":"Esc"},{"shot":"hints-desktop"},{"click":{"css":".navigation-palette button","hasText":"Esc"}},{"expect":"role:dialog:Go to session or page","visible":false}]'
yv drive new --viewport mobile --steps '[{"click":"role:button:Open sessions"},{"click":"role:button:Go to session or page"},{"expect":"role:dialog:Go to session or page"},{"expect":"css:.navigation-footer","visible":false},{"eval":"document.querySelector(\".navigation-palette button[aria-label=Close]\").innerText.trim()","equals":"Cancel"},{"shot":"no-hints-mobile"},{"click":{"css":".navigation-palette button","hasText":"Cancel"}},{"expect":"role:dialog:Go to session or page","visible":false}]'
```

### native-app-menu

Viewports: both
Model the Mac shell capability and its DOM events. The Settings and Import
sidebar rows disappear (Agents, which replaced Switchy, Automations and
Connectors stay; Hosts, Sessions and Subscriptions left the sidebar in #290 and
open from Go to), while Settings, Import and Go to remain accessible through
the menu bridge.

```sh
yv drive new --steps '[{"eval":"window.__CREW_APP_MENU__ = true; true","equals":true},{"eval":"window.dispatchEvent(new CustomEvent(\"crew:navigate\", {detail: \"settings\"})); true","equals":true},{"expect":"role:heading:Settings"},{"eval":"(() => { const t = [...document.querySelectorAll(\".sidebar-top .nav-row\")].map(e => e.textContent.trim()); return [\"New session\", \"Automations\", \"Connectors\"].every((x) => t.includes(x)) && !t.some((x) => x.startsWith(\"Settings\") || x.startsWith(\"Import\")); })()","equals":true},{"shot":"mac-sidebar"},{"eval":"window.dispatchEvent(new CustomEvent(\"crew:navigate\", {detail: \"import\"})); true","equals":true},{"expect":"role:dialog:Import from Claude Code"},{"shot":"menu-import"},{"press":"Escape"},{"eval":"window.dispatchEvent(new CustomEvent(\"crew:navigate\", {detail: \"navigation\"})); true","equals":true},{"expect":"role:dialog:Go to session or page"},{"fill":"role:combobox:Search sessions, pages and Slack","value":"import"},{"press":"Enter"},{"expect":"role:dialog:Import from Claude Code"}]'
```

### history-and-sent-file

Viewports: both
Open a sent text file and return to the same session, then use Back and
Forward through pages. A reload on an earlier entry keeps Forward available.

```sh
printf 'TEST-preview contents\n' > "$(v work)/TEST-preview.txt"
yv drive 'session:{{sid_echo}}' --steps '[{"upload":"input","files":["{{work}}/TEST-preview.txt"]},{"fill":"label:Message","value":"TEST-preview the file"},{"click":"role:button:Send"},{"click":"role:button:Open TEST-preview.txt"},{"expect":"role:dialog:TEST-preview.txt","text":"TEST-preview contents"},{"expect":"role:button:Download"},{"shot":"sent-file"},{"press":"Escape"},{"expect":"role:dialog:TEST-preview.txt","count":0},{"press":"Meta+k"},{"fill":"role:combobox:Search sessions, pages and Slack","value":"Settings"},{"press":"Enter"},{"expect":"role:heading:Settings"},{"press":"Meta+BracketLeft"},{"expect":"role:button:Open TEST-preview.txt"},{"reload":true},{"press":"Meta+BracketRight"},{"expect":"role:heading:Settings"},{"shot":"history-forward"}]'
```

### bracket-keys-walk-history

Viewports: both
Cmd-[ and Cmd-] (Ctrl off Apple platforms) do what Go back and Go forward do,
also while typing in the composer, whose draft stays. On the first entry Cmd-[
does nothing and is not left to the browser (it is default-prevented), whose own
Back would leave the app: the app keeps its own history. A terminal keeps Ctrl-[, its Escape.

```sh
yv drive 'session:{{sid_echo}}' --steps '[{"click":"label:Message"},{"fill":"label:Message","value":"TEST-bracket draft"},{"press":"Meta+k"},{"fill":"role:combobox:Search sessions, pages and Slack","value":"settings"},{"press":"Enter"},{"expect":"role:heading:Settings"},{"press":"Meta+BracketLeft"},{"expect":"label:Message","value":"TEST-bracket draft"},{"expect":"role:heading:Settings","count":0},{"click":"label:Message"},{"press":"Meta+BracketRight"},{"expect":"role:heading:Settings"},{"shot":"forward"},{"press":"Control+BracketLeft"},{"expect":"label:Message","value":"TEST-bracket draft"},{"shot":"back"},{"press":"Meta+BracketLeft"},{"eval":"(() => { window.__href = location.href; const e = new KeyboardEvent(\"keydown\", { key: \"[\", code: \"BracketLeft\", metaKey: true, bubbles: true, cancelable: true }); document.querySelector(\"textarea\").dispatchEvent(e); return e.defaultPrevented; })()","equals":true},{"press":"Meta+BracketLeft"},{"wait":500},{"eval":"location.href === window.__href","equals":true}]'
yv drive 'session:{{sid_echo}}' --viewport desktop --steps '[{"press":"Meta+k"},{"fill":"role:combobox:Search sessions, pages and Slack","value":"settings"},{"press":"Enter"},{"expect":"role:heading:Settings"},{"press":"Meta+k"},{"fill":"role:combobox:Search sessions, pages and Slack","value":"TEST-say hello"},{"press":"Enter"},{"expect":"css:.thread"},{"click":"role:button:Terminal"},{"expect":"css:.xterm","text":"$"},{"click":"label:Terminal input"},{"press":"Control+BracketLeft"},{"wait":500},{"expect":"role:heading:Settings","count":0},{"expect":"label:Terminal input"},{"shot":"terminal-keeps-ctrl-bracket"}]'
```

### cross-harness-skills

Viewports: both
The composer offers skills from the selected host and folder. Selecting one
leaves the slash command in the transcript and sends its local instructions
path to the engine.

```sh
DIR="$(v work)/TEST-skills"
mkdir -p "$DIR/.agents/skills/fixture-review"
printf '%s\n' '---' 'name: fixture-review' 'description: Review the test changes' '---' 'Check the fixture.' > "$DIR/.agents/skills/fixture-review/SKILL.md"
yv var set skill_dir "$DIR"
yv api '{"op":"skills.list","cwd":"{{skill_dir}}","ref":"test-skills"}' --wait '{"op":"skills.list","skills":[{"name":"fixture-review","description":"Review the test changes"}]}'
printf '%s\n' '{"Can you review this change?":"Yes. I can check the diff and flag anything that needs attention."}' > "$(v fake)/prompt-replies.json"
yv api '{"op":"session.create","engine":"codex","model":"fake-fast","effort":"low","cwd":"{{skill_dir}}","text":"Can you review this change?"}' --wait '{"op":"created"}' --save skill_sid=sessionId
yv drive 'session:{{skill_sid}}' --steps '[{"expect":"css:.thread","text":"I can check the diff"},{"fill":"label:Message","value":"/fixture"},{"expect":"role:listbox:Skills"},{"expect":"role:option:/fixture-review","text":"Review the test changes"},{"shot":"skill-completion"},{"press":"Enter"},{"expect":{"label":"Message"},"value":"/fixture-review "},{"fill":"label:Message","value":"/fixture-review TEST-check this"},{"click":"role:button:Send"},{"expect":"css:.thread","text":"Use the fixture-review skill."},{"expect":{"css":".thread .bubble","hasText":"/fixture-review TEST-check this"}}]'
jq -se 'any(.[].input[]; .text? and (.text | contains("fixture-review/SKILL.md")))' "$(v fake)/turn-inputs.jsonl"
yv api '{"op":"session.create","engine":"claude","model":"claude-haiku-5-5","effort":"medium","cwd":"{{skill_dir}}","text":"/fixture-review TEST-check this with Claude"}' --wait '{"op":"event","event":{"type":"assistant_message","text":"~Use the fixture-review skill."}}'
```

## Gotchas

- `.session-title` is also every sidebar row's title, so `document.querySelector(".session-title")` reads the top row, not the open session. The open session is `.session-row.active .session-title`; it is in the DOM on a phone too, inside the closed drawer.
- A `wait` or `expect` on a target needs it visible: on a phone the drawer's rows are hidden, so wait on `css:.thread` and read the row with `eval`. `selection-survives-a-re-sort` timed out at mobile on `.session-row.active` until it did that (2026-11-26).
- A message moves its session to the top of the empty palette for the rest of the area run. A recipe that re-sorts the list once per viewport needs a different target each time, checked to sit below the highlighted row first; otherwise the second viewport re-sorts nothing and passes on the bug (seen at mobile on 2026-11-26, before the guard).
