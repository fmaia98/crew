# Sidebar

Pinned sessions, then ungrouped ones newest first, then one collapsible
section per group, each row with title, model and status. A row's … menu (or
right-click) marks read or unread, renames, pins, moves to a group, archives or restores, and deletes after one
confirmation; a worktree session also offers to remove its worktree. On a
desktop-width window a row can also be dragged onto a group, the ungrouped
Sessions rows or Pinned; on the phone drawer the menu is the only way. A group
exists only while a session is in it; its header menu renames or ungroups all
of them. Pinned, archived and group live in yardd, so every window agrees;
which groups are collapsed is per browser. The Archived header is pinned to the
bottom of the session area and never scrolls away.

A session starts titled with its task's first line; as soon as it starts yardd
names it from the task, then again after its first and third completed turns
from the conversation (a session never named yet, after any turn), with a
small model (Codex `gpt-5.6-luna`, else Haiku). Scripted environments have naming
off; Setup turns it on with the fake Codex model, which answers a title only when
the conversation has `[name]`. A title typed through Rename is never replaced.

## Setup

```sh
yv iso up --env YARD_SESSION_NAMES=on,YARD_NAMING_CODEX_MODEL=fake-fast
yv iso seed
```

## Cleanup

```sh
yv iso down
```

## Recipes

### agents-come-first-and-quiet

Viewports: desktop
The agents a window knows are the first section of the list, above Pinned and
Sessions, and the heading carries no status dot any more (the owner asked for
quiet).

```sh
yv api '{"op":"agent.save","agent":{"name":"TEST-First","engine":"codex","model":"fake-fast","effort":"low"},"ref":"first"}' --wait '{"op":"agent.saved"}' --save first=agent.id
yv drive new --viewport desktop --steps '[{"expect":{"css":".session-list .agent-dms","hasText":"TEST-First"}},{"eval":"(() => { const list = document.querySelector(\".session-list\"); const agents = list.querySelector(\".agent-dms\"); const sessions = [...list.querySelectorAll(\".section-toggle\")].find((b) => b.textContent.trim().startsWith(\"Sessions\")); return !!agents && !!sessions && !!(agents.compareDocumentPosition(sessions) & Node.DOCUMENT_POSITION_FOLLOWING); })()","equals":true},{"expect":"css:.agent-dms .dot-agents","count":0},{"expect":"css:.agent-dms .dot","count":0},{"shot":"agents-first"}]'
yv api '{"op":"agent.delete","agentId":"{{first}}"}' --wait '{"op":"agents"}' >/dev/null 2>&1 || true
```

### rows-show-status

Expect at both viewports: every seeded session has a row; the approval one
carries "Needs approval" (shown as its badge, read out to screen readers). At
390 px the sidebar is a drawer, opened first.

```sh
yv drive new --viewport desktop --steps '[{"expect":{"css":".session-row","hasText":"TEST-say hello"}},{"expect":{"css":".session-row","hasText":"[cmd] TEST-run the migration"},"text":"Needs approval"},{"expect":{"role":"navigation","name":"Sessions"},"text":"TEST-hello from Claude"},{"shot":"sidebar"}]'
yv drive new --viewport mobile --steps '[{"click":"role:button:Open sessions"},{"expect":{"css":".session-row","hasText":"TEST-say hello"}},{"expect":{"css":".session-row","hasText":"[cmd] TEST-run the migration"},"text":"Needs approval"},{"expect":{"role":"navigation","name":"Sessions"},"text":"TEST-hello from Claude"},{"shot":"sidebar"}]'
```

### compact-rows-with-engine-marks

Viewports: both
A row is one line (36 px at most): the harness's own mark (Claude's starburst,
the Codex mark; never "CC" or "CX") with what the session is doing as a badge
on its corner, then the title. Model, status and account are in the row's
tooltip and read out to screen readers, not shown. No cloud icon; a remote
host's name is in the tooltip too.

```sh
yv drive new --viewport desktop --steps '[
  {"expect":{"css":".session-row","hasText":"TEST-hello from Claude"}},
  {"expect":{"css":".session-row .engine-icon-claude"}},
  {"expect":{"css":".session-row .engine-icon-codex"}},
  {"eval":"(() => { const row = [...document.querySelectorAll(\".session-row\")].find((r) => r.textContent.includes(\"TEST-run the migration\")); const box = row.getBoundingClientRect(); const icon = row.querySelector(\".row-engine .engine-icon\").getBoundingClientRect(); const badge = row.querySelector(\".row-engine .mark-approval\").getBoundingClientRect(); const title = row.querySelector(\".session-title\").getBoundingClientRect(); const visible = [...row.querySelector(\".session-text\").children].filter((e) => !e.classList.contains(\"sr-only\")).length; return [box.height <= 36, badge.left > icon.left && badge.top > icon.top && badge.right >= icon.right, icon.right <= title.left, visible, row.title.includes(\"Fake Fast · Needs approval\"), row.querySelectorAll(\".cloud\").length]; })()","equals":[true,true,true,1,true,0]},
  {"expect":{"css":".session-row","hasText":"CC"},"visible":false},
  {"shot":"rows"}
]'
yv drive new --viewport mobile --steps '[
  {"click":"role:button:Open sessions"},
  {"expect":{"css":".session-row","hasText":"TEST-hello from Claude"}},
  {"eval":"(() => { const row = [...document.querySelectorAll(\".session-row\")].find((r) => r.textContent.includes(\"TEST-run the migration\")); const box = row.getBoundingClientRect(); const icon = row.querySelector(\".row-engine .engine-icon\").getBoundingClientRect(); const badge = row.querySelector(\".row-engine .mark-approval\").getBoundingClientRect(); const title = row.querySelector(\".session-title\").getBoundingClientRect(); const visible = [...row.querySelector(\".session-text\").children].filter((e) => !e.classList.contains(\"sr-only\")).length; return [box.height <= 36, badge.left > icon.left && badge.top > icon.top && badge.right >= icon.right, icon.right <= title.left, visible, row.title.includes(\"Fake Fast · Needs approval\"), row.querySelectorAll(\".cloud\").length]; })()","equals":[true,true,true,1,true,0]},
  {"shot":"rows"}
]'
```

### hover-shows-archive

Viewports: both
On a desktop, Archive and ⋯ appear at the row's end while the pointer is on
it, and Archive takes one click. A phone has no hover: ⋯ stays, and Archive is
in its menu.

```sh
yv api '{"op":"session.create","engine":"codex","model":"fake-fast","effort":"low","cwd":"{{plain}}","text":"TEST-archive me"}' --wait '{"op":"created"}' --save arch_sid=sessionId
yv drive new --viewport desktop --steps '[
  {"expect":{"css":".session-row","hasText":"TEST-archive me"}},
  {"eval":"getComputedStyle(document.querySelector(\"[aria-label=\\\"Archive TEST-archive me\\\"]\")).opacity","equals":"0"},
  {"hover":{"css":".session-row","hasText":"TEST-archive me"}},
  {"wait":200},
  {"eval":"(() => { const item = document.querySelector(\"[aria-label=\\\"Archive TEST-archive me\\\"]\").closest(\".session-item\"); return getComputedStyle(item.querySelector(\".row-archive\")).opacity; })()","equals":"1"},
  {"shot":"hover"},
  {"click":"role:button:Archive TEST-archive me"},
  {"expect":"role:button:Archived"}
]'
yv state --expect '{"sessions":[{"id":"{{arch_sid}}","archived":true}]}'
yv api '{"op":"session.update","sessionId":"{{arch_sid}}","archived":false}'
yv drive new --viewport mobile --steps '[
  {"click":"role:button:Open sessions"},
  {"expect":{"css":".session-row","hasText":"TEST-archive me"}},
  {"eval":"(() => { const item = [...document.querySelectorAll(\".session-item\")].find((i) => i.textContent.includes(\"TEST-archive me\")); return [getComputedStyle(item.querySelector(\".row-archive\")).display, getComputedStyle(item.querySelector(\".row-more\")).opacity]; })()","equals":["none","1"]},
  {"shot":"touch"}
]'
```

### rows-mark-what-needs-you

Each row's mark and label say its state: a turning ring while running, an amber
"!" while it waits for approval, a blue dot and "Answered" for a finished turn
not opened yet (bold title), red "Failed". Opening an answered session clears
it, and it stays cleared after a reload; the others stay answered. Which answers
were seen is per browser; turns that ended before it first kept track count as
seen, so the recipe moves that point back to the start.

```sh
yv drive new --viewport desktop --steps '[{"eval":"(()=>{localStorage.setItem(\"yard.seen.since\",\"1\");localStorage.removeItem(\"yard.seen\");return 1})()"},{"reload":true},{"expect":{"css":".session-row","hasText":"TEST-say hello"},"text":"Answered"},{"expect":{"css":".session-row.unread .mark-answered"}},{"expect":{"css":".session-row","hasText":"[cmd] TEST-run the migration"},"text":"Needs approval"},{"expect":{"css":".mark-approval"}},{"expect":{"css":".session-row","hasText":"[fail] TEST-failing turn"},"text":"Failed"},{"shot":"marks"},{"click":{"css":".session-row","hasText":"TEST-say hello"}},{"expect":"css:.thread","text":"TEST-say hello"},{"wait":300},{"expect":{"css":".session-row","hasText":"TEST-say hello"},"text":"Idle"},{"reload":true},{"expect":{"css":".session-row","hasText":"TEST-say hello"},"text":"Idle"},{"expect":{"css":".session-row","hasText":"[edit] TEST-fix the greeting"},"text":"Answered"}]'
yv drive new --viewport mobile --steps '[{"eval":"(()=>{localStorage.setItem(\"yard.seen.since\",\"1\");localStorage.removeItem(\"yard.seen\");return 1})()"},{"reload":true},{"click":"role:button:Open sessions"},{"expect":{"css":".session-row","hasText":"TEST-say hello"},"text":"Answered"},{"expect":{"css":".session-row.unread .mark-answered"}},{"expect":{"css":".session-row","hasText":"[cmd] TEST-run the migration"},"text":"Needs approval"},{"expect":{"css":".mark-approval"}},{"expect":{"css":".session-row","hasText":"[fail] TEST-failing turn"},"text":"Failed"},{"shot":"marks"},{"click":{"css":".session-row","hasText":"TEST-say hello"}},{"expect":"css:.thread","text":"TEST-say hello"},{"wait":300},{"click":"role:button:Open sessions"},{"expect":{"css":".session-row","hasText":"TEST-say hello"},"text":"Idle"},{"reload":true},{"click":"role:button:Open sessions"},{"expect":{"css":".session-row","hasText":"TEST-say hello"},"text":"Idle"},{"expect":{"css":".session-row","hasText":"[edit] TEST-fix the greeting"},"text":"Answered"}]'
```

### mark-chat-unread

Marking a chat unread persists across reloads, including the open chat. Opening
it deliberately or choosing Mark as read clears it.

```sh
yv drive new --viewport desktop --steps '[{"click":"role:button:Actions for TEST-say hello"},{"click":"role:menuitem:Mark as unread"},{"expect":{"css":".session-row.unread","hasText":"TEST-say hello"},"text":"Unread"},{"reload":true},{"expect":{"css":".session-row.unread","hasText":"TEST-say hello"},"text":"Unread"},{"shot":"marked-unread"},{"click":{"css":".session-row","hasText":"TEST-say hello"}},{"expect":"css:.thread","text":"Echo: TEST-say hello"},{"expect":{"css":".session-row","hasText":"TEST-say hello"},"text":"Idle"},{"click":"role:button:Actions for TEST-say hello"},{"click":"role:menuitem:Mark as unread"},{"expect":{"css":".session-row.unread","hasText":"TEST-say hello"},"text":"Unread"},{"reload":true},{"expect":{"css":".session-row.unread","hasText":"TEST-say hello"},"text":"Unread"},{"click":"role:button:Actions for TEST-say hello"},{"click":"role:menuitem:Mark as read"},{"expect":{"css":".session-row","hasText":"TEST-say hello"},"text":"Idle"}]'
yv drive new --viewport mobile --steps '[{"click":"role:button:Open sessions"},{"click":"role:button:Actions for TEST-say hello"},{"click":"role:menuitem:Mark as unread"},{"expect":{"css":".session-row.unread","hasText":"TEST-say hello"},"text":"Unread"},{"reload":true},{"click":"role:button:Open sessions"},{"expect":{"css":".session-row.unread","hasText":"TEST-say hello"},"text":"Unread"},{"shot":"marked-unread"},{"click":{"css":".session-row","hasText":"TEST-say hello"}},{"expect":"css:.thread","text":"Echo: TEST-say hello"},{"click":"role:button:Open sessions"},{"expect":{"css":".session-row","hasText":"TEST-say hello"},"text":"Idle"},{"click":"role:button:Actions for TEST-say hello"},{"click":"role:menuitem:Mark as unread"},{"expect":{"css":".session-row.unread","hasText":"TEST-say hello"},"text":"Unread"},{"reload":true},{"click":"role:button:Open sessions"},{"expect":{"css":".session-row.unread","hasText":"TEST-say hello"},"text":"Unread"},{"click":"role:button:Actions for TEST-say hello"},{"click":"role:menuitem:Mark as read"},{"expect":{"css":".session-row","hasText":"TEST-say hello"},"text":"Idle"}]'
```

### rename-session

Viewports: both
The session menu starts with the current name selected. Save updates the row
and conversation, and keeps the renamed session after reload. Cancel keeps
the old name. The seeded names come back at the end: later
recipes find these sessions by them.

```sh
yv drive 'session:{{sid_echo}}' --viewport desktop --steps '[{"click":"role:button:Actions for TEST-say hello"},{"click":"role:menuitem:Rename"},{"expect":"label:Session name","value":"TEST-say hello"},{"eval":"document.activeElement.value === document.activeElement.value.slice(document.activeElement.selectionStart, document.activeElement.selectionEnd)","equals":true},{"fill":"label:Session name","value":"   "},{"expect":"role:button:Save name","enabled":false},{"fill":"label:Session name","value":"  TEST-Release notes  "},{"shot":"rename-dialog"},{"press":"Enter"},{"expect":"role:button:Actions for TEST-Release notes"},{"expect":"role:heading:TEST-Release notes"},{"expect":"css:.thread","text":"Echo: TEST-say hello"},{"reload":true},{"expect":"role:heading:TEST-Release notes"},{"shot":"renamed-session"}]'
yv drive new --viewport mobile --steps '[{"click":"role:button:Open sessions"},{"click":"role:button:Actions for [think] TEST-plan"},{"click":"role:menuitem:Rename"},{"expect":"role:dialog:Rename session","inViewport":true},{"fill":"label:Session name","value":"TEST-Canceled"},{"click":"role:button:Cancel"},{"expect":"role:button:Actions for [think] TEST-plan"},{"click":"role:button:Actions for [think] TEST-plan"},{"click":"role:menuitem:Rename"},{"fill":"label:Session name","value":"TEST-Plan for release"},{"shot":"rename-dialog"},{"click":"role:button:Save name"},{"expect":"role:button:Actions for TEST-Plan for release"},{"click":{"css":".session-row","hasText":"TEST-Plan for release"}},{"expect":"role:heading:TEST-Plan for release"},{"shot":"renamed-session"}]'
yv api '{"op":"session.rename","sessionId":"{{sid_echo}}","title":"TEST-say hello"}' --wait '{"op":"session","session":{"id":"{{sid_echo}}","title":"TEST-say hello"}}'
yv api '{"op":"session.rename","sessionId":"{{sid_think}}","title":"[think] TEST-plan the refactor"}' --wait '{"op":"session","session":{"id":"{{sid_think}}","title":"[think] TEST-plan the refactor"}}'
```

### fold-a-section

Viewports: both
Every list in the sidebar folds from its heading: Sessions here (Pinned,
Slack and Agents alike). Folded, the heading shows how many it holds and
the dot of a session that waits for approval, and it stays folded after a
reload. A click opens it again.

```sh
yv drive new --viewport desktop --steps '[{"expect":{"css":".section-toggle","hasText":"Sessions"}},{"click":{"css":".section-toggle","hasText":"Sessions"}},{"expect":{"css":".session-row","hasText":"TEST-say hello"},"count":0},{"expect":{"css":".section-toggle[aria-expanded=false]"},"text":"Sessions"},{"eval":"/^Sessions\\d+$/.test(document.querySelector(\".section-toggle[aria-expanded=false]\").textContent)","equals":true},{"shot":"folded"},{"reload":true},{"expect":{"css":".session-row","hasText":"TEST-say hello"},"count":0},{"click":{"css":".section-toggle","hasText":"Sessions"}},{"expect":{"css":".session-row","hasText":"TEST-say hello"}}]'
yv drive new --viewport mobile --steps '[{"click":"role:button:Open sessions"},{"click":{"css":".section-toggle","hasText":"Sessions"}},{"expect":{"css":".session-row","hasText":"TEST-say hello"},"count":0},{"shot":"folded"},{"click":{"css":".section-toggle","hasText":"Sessions"}},{"expect":{"css":".session-row","hasText":"TEST-say hello"}}]'
```

### pin-and-unpin

Pin moves the row under "Pinned"; the daemon stores it.

```sh
yv drive new --viewport desktop --steps '[{"click":"role:button:Actions for TEST-say hello"},{"click":"role:menuitem:Pin"},{"expect":"css:.list-head","text":"Pinned"}]'
yv state --expect '{"sessions":[{"id":"{{sid_echo}}","pinned":true}]}'
yv drive new --viewport desktop --steps '[{"click":"role:button:Actions for TEST-say hello"},{"click":"role:menuitem:Unpin"},{"expect":"text:Pinned","visible":false}]'
yv state --expect '{"sessions":[{"id":"{{sid_echo}}","pinned":false}]}'
```

### server-status-in-the-bottom-bar

Viewports: both
The host status stays at the right of the bottom bar and opens Hosts.

```sh
yv drive new --steps '[{"expect":"css:.sidebar .host-status-chip","count":0},{"expect":"css:.usage-bar .host-status-chip","inViewport":true},{"eval":"document.querySelector(\".usage-hosts\").getBoundingClientRect().right > document.querySelector(\".usage-accounts\").getBoundingClientRect().right","equals":true},{"shot":"host-status-bottom-right"},{"click":"css:.host-status-chip"},{"expect":"role:heading:Hosts"}]'
```

### archive-and-restore

Archive removes the row from the sidebar. Archived sessions opens a page with
the row's existing actions, including Restore.

```sh
yv drive new --viewport desktop --steps '[{"click":"role:button:Actions for [think] TEST-plan"},{"click":"role:menuitem:Archive"},{"expect":{"css":".sidebar .session-row","hasText":"[think] TEST-plan"},"count":0}]'
yv state --expect '{"sessions":[{"id":"{{sid_think}}","archived":true}]}'
yv drive new --viewport desktop --steps '[{"click":"role:button:New conversation options"},{"click":"role:menuitem:Archived sessions"},{"expect":"role:heading:Archived sessions"},{"click":"role:button:Actions for [think] TEST-plan"},{"click":"role:menuitem:Restore"},{"expect":{"css":".archived-session-list .session-row","hasText":"[think] TEST-plan"},"count":0},{"expect":{"css":".sidebar .session-row","hasText":"[think] TEST-plan"}}]'
yv state --expect '{"sessions":[{"id":"{{sid_think}}","archived":false}]}'
```

### archiving-the-open-session-keeps-the-list-closed

Viewports: desktop
Archiving the session you are looking at leaves the session open. Visiting the
archive and opening that session preserves the browser history in both directions.

```sh
yv drive 'session:{{sid_echo}}' --viewport desktop --steps '[{"click":"role:button:Actions for TEST-say hello"},{"click":"role:menuitem:Archive"},{"expect":{"css":".sidebar .session-row","hasText":"TEST-say hello"},"count":0},{"expect":"role:heading:TEST-say hello"},{"shot":"archived-open-session"},{"click":"role:button:New conversation options"},{"click":"role:menuitem:Archived sessions"},{"expect":"role:heading:Archived sessions"},{"click":{"css":".archived-session-list .session-row","hasText":"TEST-say hello"}},{"expect":"role:heading:TEST-say hello"},{"press":"Meta+BracketLeft"},{"expect":"role:heading:Archived sessions"},{"press":"Meta+BracketRight"},{"expect":"role:heading:TEST-say hello"},{"press":"Meta+BracketLeft"},{"click":"role:button:Actions for TEST-say hello"},{"click":"role:menuitem:Restore"},{"expect":{"css":".sidebar .session-row","hasText":"TEST-say hello"}}]'
yv state --expect '{"sessions":[{"id":"{{sid_echo}}","archived":false}]}'
```

### delete-keeps-worktree

"Delete…" then "Delete, keep the worktree" removes the session and leaves its folder.

```sh
yv state --save fail_cwd='sessions[id={{sid_fail}}].cwd'
yv drive new --viewport desktop --steps '[{"click":"role:button:Actions for [fail] TEST-failing turn"},{"click":"role:menuitem:Delete…"},{"click":"role:menuitem:Delete, keep the worktree"},{"expect":{"css":".session-row","hasText":"[fail] TEST-failing turn"},"visible":false}]'
test -d "$(v fail_cwd)"
```

### group-new

"Move to group…", "New group…" and a name put the session under a header with the name and a count.

```sh
yv drive new --viewport desktop --steps '[{"click":"role:button:Actions for TEST-say hello"},{"click":"role:menuitem:Move to group…"},{"click":"role:menuitem:New group…"},{"fill":"label:Group name","value":"Release"},{"press":"Enter"},{"expect":{"css":".group-head","hasText":"Release"},"text":"1"}]'
yv state --expect '{"sessions":[{"id":"{{sid_echo}}","group":"Release"}]}'
```

### group-move-to-existing

The menu lists the existing group; choosing it joins the section.

```sh
yv drive new --viewport desktop --steps '[{"click":"role:button:Actions for [think] TEST-plan"},{"click":"role:menuitem:Move to group…"},{"click":"role:menuitem:Release"},{"expect":{"css":".group-head","hasText":"Release"},"text":"2"}]'
yv state --expect '{"sessions":[{"id":"{{sid_think}}","group":"Release"}]}'
```

### group-drag-out-to-ungrouped

Viewports: desktop. Dragging a grouped row onto the ungrouped rows takes it out
of its group (`session.update { group: null }`); the dragged row dims and the
Sessions area lights up while it is held there. Phones (the drawer below
700 px) have no HTML5 drag on touch, so rows there are not draggable and the
row menu is the way; the last step checks that.

```sh
yv drive new --viewport desktop --steps '[{"drag":{"css":".session-item","hasText":"TEST-say hello"},"to":{"css":".session-item","hasText":"[edit] TEST-fix the greeting"},"during":"held-over-sessions"},{"expect":{"css":".group-head","hasText":"Release"},"text":"1"},{"expect":{"css":".group-zone .session-row","hasText":"TEST-say hello"},"visible":false}]'
yv state --expect '{"sessions":[{"id":"{{sid_echo}}","group":null},{"id":"{{sid_think}}","group":"Release"}]}'
yv drive new --viewport mobile --steps '[{"click":"role:button:Open sessions"},{"expect":{"css":".session-row","hasText":"TEST-say hello"}},{"eval":"document.querySelectorAll(\".session-item[draggable=true]\").length","equals":0}]'
```

### group-drag-into-group

Viewports: desktop. Dropping a row on a group's header moves it into the group;
on a collapsed group, resting there for a moment opens it first.

```sh
yv drive new --viewport desktop --steps '[{"click":{"css":".group-toggle","hasText":"Release"}},{"expect":{"css":".session-row","hasText":"[think] TEST-plan"},"visible":false},{"drag":{"css":".session-item","hasText":"TEST-say hello"},"to":{"css":".group-head","hasText":"Release"},"hold":900,"during":"held-over-group"},{"expect":{"css":".group-head","hasText":"Release"},"text":"2"},{"expect":{"css":".group-zone .session-row","hasText":"TEST-say hello"}},{"expect":{"css":".group-zone .session-row","hasText":"[think] TEST-plan"}}]'
yv state --expect '{"sessions":[{"id":"{{sid_echo}}","group":"Release"}]}'
```

### group-drag-noop

Viewports: desktop. Dropping a row on the group it is already in sends nothing:
the group refuses the drop, so the session's `updatedAt` does not move.

```sh
yv state --save think_at='sessions[id={{sid_think}}].updatedAt'
yv drive new --viewport desktop --steps '[{"drag":{"css":".session-item","hasText":"[think] TEST-plan"},"to":{"css":".group-head","hasText":"Release"},"during":"held-over-own-group"},{"expect":{"css":".group-head","hasText":"Release"},"text":"2"},{"expect":"css:.drop-over","visible":false}]'
yv state --expect '{"sessions":[{"id":"{{sid_think}}","group":"Release","updatedAt":{{think_at}}}]}'
```

### group-collapse-persists

Clicking the header hides the group's rows; the choice survives a reload (kept in this browser).

```sh
yv drive new --viewport desktop --steps '[{"click":{"css":".group-toggle","hasText":"Release"}},{"expect":{"css":".session-row","hasText":"TEST-say hello"},"visible":false},{"reload":true},{"goto":"new"},{"expect":{"css":".group-head","hasText":"Release"}},{"expect":{"css":".session-row","hasText":"TEST-say hello"},"visible":false},{"click":{"css":".group-toggle","hasText":"Release"}},{"expect":{"css":".session-row","hasText":"TEST-say hello"}}]'
```

### group-rename

Rename in the header menu changes the group of every session in it.

```sh
yv drive new --viewport desktop --steps '[{"click":"role:button:Actions for group Release"},{"click":"role:menuitem:Rename"},{"fill":"label:Group name","value":"Shipping"},{"press":"Enter"},{"expect":{"css":".group-head","hasText":"Shipping"},"text":"2"},{"expect":{"css":".group-head","hasText":"Release"},"visible":false}]'
yv state --expect '{"sessions":[{"id":"{{sid_echo}}","group":"Shipping"},{"id":"{{sid_think}}","group":"Shipping"}]}'
```

### group-remove-from-group

"Remove from group" takes one session out; the group keeps the rest.

```sh
yv drive new --viewport desktop --steps '[{"click":"role:button:Actions for [think] TEST-plan"},{"click":"role:menuitem:Remove from group"},{"expect":{"css":".group-head","hasText":"Shipping"},"text":"1"}]'
yv state --expect '{"sessions":[{"id":"{{sid_think}}","group":null},{"id":"{{sid_echo}}","group":"Shipping"}]}'
```

### group-ungroup

Ungroup empties the group: the header is gone and the sessions are ungrouped.

```sh
yv drive new --viewport desktop --steps '[{"click":"role:button:Actions for group Shipping"},{"click":"role:menuitem:Ungroup"},{"expect":"css:.group-head","visible":false},{"expect":{"css":".session-row","hasText":"TEST-say hello"}}]'
yv state --expect '{"sessions":[{"id":"{{sid_echo}}","group":null}]}'
```

### group-count-clear-of-the-menu-button

Viewports: both
A group whose name is cut off still shows its session count. The header's ···
button (always shown on touch, on hover or focus on desktop) sits after the
count, not on top of it, the way session rows make room for theirs.

```sh
yv api '{"op":"session.update","sessionId":"{{sid_echo}}","group":"TEST-a group name long enough to be cut off"}' --wait '{"op":"session","session":{"id":"{{sid_echo}}","group":"TEST-a group name long enough to be cut off"}}'
yv drive new --viewport desktop --steps '[{"hover":"css:.group-head"},{"wait":300},{"eval":"(() => { const h = document.querySelector(\".group-head\"); const c = h.querySelector(\".group-toggle > .muted\").getBoundingClientRect(); const m = h.querySelector(\".row-more\"); return getComputedStyle(m).opacity === \"1\" && c.width > 0 && c.right <= m.getBoundingClientRect().left; })()","equals":true},{"shot":"group-count-hover"}]'
yv drive new --viewport mobile --steps '[{"click":"role:button:Open sessions"},{"wait":300},{"eval":"(() => { const h = document.querySelector(\".group-head\"); const c = h.querySelector(\".group-toggle > .muted\").getBoundingClientRect(); const m = h.querySelector(\".row-more\"); return getComputedStyle(m).opacity === \"1\" && c.width > 0 && c.right <= m.getBoundingClientRect().left; })()","equals":true},{"shot":"group-count-touch"}]'
yv api '{"op":"session.update","sessionId":"{{sid_echo}}","group":null}'
yv state --expect '{"sessions":[{"id":"{{sid_echo}}","group":null}]}'
```

### collapsed-group-shows-a-waiting-approval

Viewports: both
A collapsed group hides its rows, so a session in it that waits for approval
would leave no sign in the sidebar. The group's header carries the amber dot
the Automations row uses for hidden runs ("A session needs approval"), only
while the group is collapsed: open, the row's own mark says it.

```sh
yv api '{"op":"session.update","sessionId":"{{sid_cmd}}","group":"TEST-waiting"}' --wait '{"op":"session","session":{"id":"{{sid_cmd}}","group":"TEST-waiting"}}'
yv state --expect '{"sessions":[{"id":"{{sid_cmd}}","status":"needs_approval","group":"TEST-waiting"}]}'
yv drive new --viewport desktop --steps '[{"expect":{"css":".session-row","hasText":"[cmd] TEST-run the migration"}},{"expect":"role:img:A session needs approval","visible":false},{"click":{"css":".group-toggle","hasText":"TEST-waiting"}},{"expect":{"css":".session-row","hasText":"[cmd] TEST-run the migration"},"visible":false},{"expect":{"css":".group-head","hasText":"TEST-waiting"},"text":"1"},{"expect":"role:img:A session needs approval"},{"shot":"collapsed-group-approval"}]'
yv drive new --viewport mobile --steps '[{"click":"role:button:Open sessions"},{"click":{"css":".group-toggle","hasText":"TEST-waiting"}},{"expect":{"css":".session-row","hasText":"[cmd] TEST-run the migration"},"visible":false},{"expect":"role:img:A session needs approval"},{"shot":"collapsed-group-approval"}]'
yv api '{"op":"session.update","sessionId":"{{sid_cmd}}","group":null}'
yv state --expect '{"sessions":[{"id":"{{sid_cmd}}","group":null}]}'
```

### collapsed-archive-menu-shows-a-waiting-approval

Viewports: both
Archived sessions can still need approval. The New session dropdown carries
the same amber dot as a collapsed group. Open Archived sessions from that
menu to see the session's own mark.

```sh
yv state --expect '{"sessions":[{"id":"{{sid_cmd}}","status":"needs_approval"}]}'
yv api '{"op":"session.update","sessionId":"{{sid_cmd}}","archived":true}' --wait '{"op":"session","session":{"id":"{{sid_cmd}}","archived":true}}'
yv drive new --viewport desktop --steps '[{"expect":"role:button:New conversation options"},{"expect":{"css":".session-row","hasText":"[cmd] TEST-run the migration"},"visible":false},{"expect":"role:img:A session needs approval"},{"shot":"collapsed-archived-approval"},{"click":"role:button:New conversation options"},{"click":"role:menuitem:Archived sessions"},{"expect":"role:heading:Archived sessions"},{"expect":{"css":".archived-session-list .session-row","hasText":"[cmd] TEST-run the migration"}},{"expect":"role:img:A session needs approval","visible":false}]'
yv drive new --viewport mobile --steps '[{"click":"role:button:Open sessions"},{"expect":"role:button:New conversation options"},{"expect":"role:img:A session needs approval"},{"shot":"collapsed-archived-approval"}]'
yv api '{"op":"session.update","sessionId":"{{sid_cmd}}","archived":false}' --wait '{"op":"session","session":{"id":"{{sid_cmd}}","archived":false}}'
yv state --expect '{"sessions":[{"id":"{{sid_cmd}}","status":"needs_approval","archived":false}]}'
```

### archive-menu-stays-above-scroll

Viewports: both
With many sessions the sidebar scrolls independently of the New session dropdown. Archived sessions opens a full page that survives a reload.

```sh
for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14; do yv api '{"op":"session.create","engine":"codex","model":"fake-fast","effort":"low","cwd":"{{repo}}","worktree":true,"permission":"ask","text":"TEST-many '$i'"}' > /dev/null; done
yv api '{"op":"session.update","sessionId":"{{sid_think}}","archived":true}' --wait '{"op":"session","session":{"id":"{{sid_think}}","archived":true}}'
PAGE='[{"click":"role:button:New conversation options"},{"shot":"archive-menu"},{"click":"role:menuitem:Archived sessions"},{"expect":"role:heading:Archived sessions"},{"expect":"role:dialog:Archived sessions","count":0},{"expect":{"css":".archived-session-list .session-row","hasText":"[think] TEST-plan"},"inViewport":true},{"eval":"location.hash","equals":"#/sessions/archived"},{"shot":"archived-sessions-page"},{"reload":true},{"expect":"role:heading:Archived sessions"},{"expect":{"css":".archived-session-list .session-row","hasText":"[think] TEST-plan"}}]'
yv drive new --viewport desktop --steps "$(jq -cn --argjson page "$PAGE" '[{eval:"(window.__CREW_APP_MENU__ = true, true)",equals:true},{eval:"(document.querySelector(\".session-list\").scrollTop = 9999, document.querySelector(\".session-list\").scrollHeight > document.querySelector(\".session-list\").clientHeight)",equals:true},{expect:"role:button:New conversation options",inViewport:true}] + $page')"
yv drive new --viewport mobile --steps "$(jq -cn --argjson page "$PAGE" '[{click:"role:button:Open sessions"}] + $page')"
```

### hand-off-keeps-the-group

A hand-off from a grouped session puts the new session in the same group.
It uses the Claude session: earlier recipes delete `sid_fail` and archive `sid_think`.

```sh
yv api '{"op":"session.update","sessionId":"{{sid_claude}}","group":"TEST-handoff"}' --wait '{"op":"session","session":{"id":"{{sid_claude}}","group":"TEST-handoff"}}'
yv api '{"op":"session.handoff","sessionId":"{{sid_claude}}","engine":"codex","model":"fake-fast","effort":"low"}' --wait '{"op":"created"}'
yv state --expect '{"sessions":[{"engine":"codex","title":"TEST-hello from Claude","group":"TEST-handoff"}]}'
yv drive new --viewport desktop --steps '[{"expect":{"css":".group-head","hasText":"TEST-handoff"},"text":"2"}]'
```

### hand-off-from-a-pinned-session-stays-in-its-group

Viewports: both
A hand-off from a pinned, grouped session is not pinned. Its row is listed in
the group it belongs to, not nested under the pinned parent, so the group's
count matches the rows under it.

```sh
yv api '{"op":"session.update","sessionId":"{{sid_echo}}","pinned":true,"group":"TEST-pinned"}' --wait '{"op":"session","session":{"id":"{{sid_echo}}","pinned":true,"group":"TEST-pinned"}}'
yv api '{"op":"session.handoff","sessionId":"{{sid_echo}}","engine":"codex","model":"fake-deep","effort":"low"}' --wait '{"op":"created"}'
yv state --expect '{"sessions":[{"engine":"codex","title":"TEST-say hello","model":"fake-deep","group":"TEST-pinned","pinned":false}]}'
yv drive new --viewport desktop --steps '[{"expect":{"css":".group-head","hasText":"TEST-pinned"},"text":"1"},{"expect":{"css":".group-zone .session-row","hasText":"Fake Deep"}},{"eval":"[...document.querySelectorAll(\".session-list .drop-zone\")].find(z => z.querySelector(\".list-head\")?.textContent === \"Pinned\").textContent.includes(\"Fake Deep\")","equals":false},{"shot":"pinned-handover"}]'
yv drive new --viewport mobile --steps '[{"click":"role:button:Open sessions"},{"expect":{"css":".group-head","hasText":"TEST-pinned"},"text":"1"},{"expect":{"css":".group-zone .session-row","hasText":"Fake Deep"}},{"eval":"[...document.querySelectorAll(\".session-list .drop-zone\")].find(z => z.querySelector(\".list-head\")?.textContent === \"Pinned\").textContent.includes(\"Fake Deep\")","equals":false},{"shot":"pinned-handover"}]'
```

### link-from-the-row-menu-and-thread

Viewports: both
The session row's context menu handles links. Drag a Codex session from
the sidebar into an open Claude conversation to link it to that session.

```sh
yv api '{"op":"session.create","engine":"claude","model":"claude-haiku-5-5","effort":"low","cwd":"{{repo}}","worktree":true,"text":"TEST-Link menu parent"}' --wait '{"op":"created"}' --save link_menu_parent=sessionId
yv api '{"op":"session.create","engine":"codex","model":"fake-fast","effort":"low","cwd":"{{repo}}","worktree":true,"text":"TEST-Link menu child"}' --wait '{"op":"created"}' --save link_menu_child=sessionId
yv drive 'session:{{link_menu_parent}}' --viewport desktop --out .verify/link-menu-desktop --steps '[
  {"shot":"open-session"},
  {"expect":"role:button:Actions for TEST-Link menu parent"},
  {"eval":"document.querySelector(\"[aria-label=\\\"Actions for TEST-Link menu parent\\\"]\").scrollIntoView({block:\"center\"})"},
  {"wait":400},
  {"click":"role:button:Actions for TEST-Link menu parent"},
  {"expect":"role:menuitem:Linked sessions…"},
  {"press":"Escape"},
  {"expect":"role:button:Linked sessions","count":0},
  {"drag":{"css":".session-item","hasText":"TEST-Link menu child"},"to":"css:.thread .scroll","during":"drag-to-session"},
  {"expect":{"css":".session-children .session-row","hasText":"TEST-Link menu child"}},
  {"eval":"document.querySelector(\"[aria-label=\\\"Actions for TEST-Link menu child\\\"]\").scrollIntoView({block:\"center\"})"},
  {"wait":400},
  {"click":"role:button:Actions for TEST-Link menu child"},
  {"click":"role:menuitem:Linked sessions…"},
  {"expect":{"css":".row-menu .menu-item","hasText":"TEST-Link menu parent"},"text":"Parent"},
  {"shot":"linked-menu"}]'
yv state --expect '{"sessions":[{"id":"{{link_menu_child}}","parent":"{{link_menu_parent}}"}]}'
yv drive 'session:{{link_menu_parent}}' --viewport mobile --out .verify/link-menu-mobile --steps '[
  {"expect":"role:button:Linked sessions","count":0},
  {"click":"role:button:Open sessions"},
  {"expect":"role:button:Actions for TEST-Link menu child"},
  {"eval":"document.querySelector(\"[aria-label=\\\"Actions for TEST-Link menu child\\\"]\").scrollIntoView({block:\"center\"})"},
  {"wait":400},
  {"click":"role:button:Actions for TEST-Link menu child"},
  {"click":"role:menuitem:Linked sessions…"},
  {"expect":{"css":".row-menu .menu-item","hasText":"TEST-Link menu parent"},"text":"Parent"},
  {"shot":"linked-menu"}]'
```

### linked-work-under-a-pinned-ancestor

Viewports: both
Ungrouped active work is visible beneath its pinned ancestor, including
when the branch continues through an archived session.

```sh
yv api '{"op":"session.create","engine":"claude","model":"claude-haiku-5-5","effort":"low","cwd":"{{repo}}","worktree":true,"text":"TEST-Pinned review"}' --wait '{"op":"created"}' --save link_pinned=sessionId
yv api '{"op":"session.create","engine":"codex","model":"fake-fast","effort":"low","cwd":"{{repo}}","worktree":true,"text":"TEST-Active continuation"}' --wait '{"op":"created"}' --save link_active=sessionId
yv api '{"op":"session.update","sessionId":"{{link_pinned}}","pinned":true}' --wait '{"op":"session","session":{"id":"{{link_pinned}}","pinned":true}}'
yv api '{"op":"session.create","engine":"codex","model":"fake-fast","effort":"low","cwd":"{{repo}}","worktree":true,"text":"TEST-Intermediate reviewer","parent":"{{link_pinned}}"}' --wait '{"op":"created"}' --save intermediate=sessionId
yv api '{"op":"session.link","sessionId":"{{link_active}}","parent":"{{intermediate}}"}' --wait '{"op":"session","session":{"id":"{{link_active}}","parent":"{{intermediate}}"}}'
yv api '{"op":"session.update","sessionId":"{{intermediate}}","archived":true}' --wait '{"op":"session","session":{"id":"{{intermediate}}","archived":true}}'
STEPS='[{"expect":{"role":"group","name":"Linked sessions for TEST-Pinned review"},"text":"TEST-Active continuation"},{"expect":{"css":".session-row","hasText":"TEST-Intermediate reviewer"},"count":0},{"expect":"role:img:Linked to TEST-Intermediate reviewer"},{"shot":"linked-work"}]'
yv drive new --viewport desktop --steps "$STEPS"
yv drive new --viewport mobile --steps "$(jq -nc --argjson steps "$STEPS" '[{click:"role:button:Open sessions"}] + $steps')"
```

### open-linked-sessions-across-providers

Viewports: both
A Codex hand-off can open its archived Claude parent, and the parent can
open the continuation. The links work even when the two rows have different
sidebar placements.

```sh
yv api '{"op":"session.create","engine":"claude","model":"claude-haiku-5-5","effort":"low","cwd":"{{repo}}","worktree":true,"text":"TEST-Linked PR review"}' --wait '{"op":"created"}' --save linked_parent=sessionId
yv api '{"op":"session.open","sessionId":"{{linked_parent}}"}' --wait '{"op":"history"}'
for i in $(seq 60); do
  yv state --expect '{"sessions":[{"id":"{{linked_parent}}","status":"idle"}]}' >/dev/null && break
  sleep 0.2
done
yv api '{"op":"session.handoff","sessionId":"{{linked_parent}}","engine":"codex","model":"fake-fast","effort":"low"}' --wait '{"op":"created"}' --save linked_child=sessionId
yv api '{"op":"session.update","sessionId":"{{linked_parent}}","archived":true}' --wait '{"op":"session","session":{"id":"{{linked_parent}}","archived":true}}'
for vp in desktop mobile; do
  STEPS='[{"expect":"role:heading:TEST-Linked PR review"},{"shot":"session"},
    {"expect":"role:button:Actions for TEST-Linked PR review"},
    {"eval":"document.querySelector(\"[aria-label=\\\"Actions for TEST-Linked PR review\\\"]\").scrollIntoView({block:\"center\"})"},
    {"wait":400},
    {"click":"role:button:Actions for TEST-Linked PR review"},
    {"click":"role:menuitem:Linked sessions…"},
    {"expect":{"css":".session-link","hasText":"Claude"},"text":"Archived"},
    {"shot":"links"},{"click":{"css":".session-link","hasText":"Claude"}},
    {"eval":"location.hash","equals":"#/s/{{linked_parent}}"}]'
  if test "$vp" = mobile; then
    STEPS=$(jq -nc --argjson steps "$STEPS" '$steps[:2] + [{click:"role:button:Open sessions"}] + $steps[2:]')
  fi
  yv drive 'session:{{linked_child}}' --viewport "$vp" --out ".verify/linked-sessions-$vp" --steps "$STEPS"
done
yv drive new --viewport desktop --steps '[{"eval":"location.hash = \"#/sessions/archived\""},{"expect":"role:heading:Archived sessions"},{"click":"css:.archived-session-list button[aria-label=\"Actions for TEST-Linked PR review\"]"},{"click":"role:menuitem:Linked sessions…"},{"expect":{"css":".session-link","hasText":"Codex"}},{"click":{"css":".session-link","hasText":"Codex"}},{"eval":"location.hash","equals":"#/s/{{linked_child}}"}]'
```

### start-and-manage-a-linked-session

Viewports: desktop
A new session can keep its parent while it works independently. Changing or
removing the link preserves both conversations.

```sh
yv api '{"op":"session.create","engine":"codex","model":"fake-fast","effort":"low","cwd":"{{repo}}","worktree":true,"text":"TEST-Alternate reviewer"}' --wait '{"op":"created"}'
yv drive 'session:{{sid_claude}}' --viewport desktop --steps '[{"click":"role:button:Actions for TEST-hello from Claude"},{"click":"role:menuitem:Linked sessions…"},{"click":"role:menuitem:New linked session"},{"expect":"role:heading:New linked session"},{"expect":"role:button:Open parent TEST-hello from Claude"},{"click":"css:.account-trigger"},{"click":{"role":"menuitemradio","name":"Codex · Default"}},{"press":"Escape"},{"fill":"label:Message","value":"TEST-separate PR checks"},{"click":{"role":"button","name":"Send","exact":true}},{"expect":"css:.thread","text":"Echo: TEST-separate PR checks"},{"click":"role:button:Actions for TEST-separate PR checks"},{"click":"role:menuitem:Linked sessions…"},{"expect":{"css":".session-link","hasText":"Claude"},"text":"Parent"},{"shot":"new-linked-chat"},{"click":"role:menuitem:Change parent session…"},{"fill":"label:Find a parent session","value":"TEST-Alternate reviewer"},{"click":{"css":".session-link","hasText":"TEST-Alternate reviewer"}},{"click":"role:button:Actions for TEST-separate PR checks"},{"click":"role:menuitem:Linked sessions…"},{"expect":{"css":".session-link","hasText":"TEST-Alternate reviewer"},"text":"Parent"},{"click":"role:menuitem:Unlink from parent"},{"click":"role:button:Actions for TEST-separate PR checks"},{"click":"role:menuitem:Linked sessions…"},{"expect":{"css":".session-link","hasText":"TEST-Alternate reviewer"},"count":0},{"expect":"role:menuitem:Link to a parent session…"}]'
```

### menu-on-a-row-below-the-fold

With more sessions than the list shows, scrolling down to an older row and
opening its … menu works at both viewports: the menu opens on screen and its Rename asks for the name. Scrolling
closes an open row menu on purpose (a fixed menu would drift away from its
row), so the steps scroll the list first and let it settle before the click.

```sh
for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24; do yv api '{"op":"session.create","engine":"codex","model":"fake-fast","effort":"low","cwd":"{{plain}}","text":"TEST-filler '$i'"}' --wait '{"op":"event","event":{"type":"turn_completed"}}'; done
yv drive new --viewport desktop --steps '[{"expect":{"css":".session-row","hasText":"TEST-filler 24"}},{"eval":"(()=>{const l=document.querySelector(\".session-list\");const b=document.querySelector(\"[aria-label=\\\"Actions for [edit] TEST-fix the greeting\\\"]\");const below=b.getBoundingClientRect().top>=l.getBoundingClientRect().bottom;b.scrollIntoView({block:\"center\"});return below})()","equals":true},{"wait":400},{"click":"role:button:Actions for [edit] TEST-fix the greeting"},{"expect":"role:menuitem:Rename","inViewport":true},{"shot":"menu-below-fold"},{"click":"role:menuitem:Rename"},{"expect":"label:Session name","value":"[edit] TEST-fix the greeting"},{"press":"Escape"}]'
yv drive new --viewport mobile --steps '[{"click":"role:button:Open sessions"},{"expect":{"css":".session-row","hasText":"TEST-filler 24"}},{"eval":"(()=>{const l=document.querySelector(\".session-list\");const b=document.querySelector(\"[aria-label=\\\"Actions for [edit] TEST-fix the greeting\\\"]\");const below=b.getBoundingClientRect().top>=l.getBoundingClientRect().bottom;b.scrollIntoView({block:\"center\"});return below})()","equals":true},{"wait":400},{"click":"role:button:Actions for [edit] TEST-fix the greeting"},{"expect":"role:menuitem:Rename","inViewport":true},{"shot":"menu-below-fold"},{"click":"role:menuitem:Rename"},{"expect":"label:Session name","value":"[edit] TEST-fix the greeting"},{"press":"Escape"}]'
```

### session-named-from-the-conversation

After the first turn the row shows the generated title instead of the task's first line.

```sh
yv api '{"op":"session.create","engine":"codex","model":"fake-fast","effort":"low","cwd":"{{work}}","text":"[name] TEST-hey can you look at this"}' --wait '{"op":"session","session":{"title":"Fake named session"}}'
yv drive new --viewport desktop --steps '[{"expect":{"css":".session-title","hasText":"Fake named session"}},{"expect":{"css":".session-title","hasText":"TEST-hey can you look"},"visible":false}]'
```

## Gotchas

- Row menus render on document.body (a portal), so find menu items by role, not inside the row.
- A click on a row's … button that first has to scroll the row into view
  (`drive` does that by itself) opens the menu and closes it again at once: the
  scroll event lands after the click, and scrolling closes row menus on
  purpose. With more sessions than fit (more than about 9 on a phone), scroll
  `.session-list` and wait before clicking, as menu-on-a-row-below-the-fold does.
  Found by the patrol run of 2026-11-21 01:00.
