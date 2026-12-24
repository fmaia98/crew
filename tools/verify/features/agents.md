# Mates

Named mates the user talks to by name, one conversation each for its whole
life. The Mates page is a grid of cards (side by side on a wide window,
stacked below 700 px, rows lining up): a little 3D face that breathes, blinks
and glances now and then (and bounces, looks around and talks while its agent
works), name and `@handle`,
what it is for, how it runs, a status line from its conversation, Message and
Edit. There is no built-in agent: Scout was removed, and `#/assistant` (and
Switchy's name in Cmd-K) still lands here. New agent opens no form: it makes
an agent named New-agent and opens its conversation, which greets the user
("Hi! What should I do?") with ideas, Add it to Slack and Discard. The agent
sets itself up from what the user says with its `update_setup` tool (name,
notes, look, model); a folder of the user's, more access and Slack wait in
cards above the reply box ("<Name> asks"). An agent's conversation is an
ordinary session tagged with it but never a sidebar row: the Agents nav row
and the card carry its state (working, needs approval, needs you, an unseen
answer). Its view has the agent's header (face, name, Add to Slack, Edit)
and, for an agent in its own folder, no Terminal pane. Typing `@` in a
message box offers the agents; a message that starts with `@handle` goes to
that agent's conversation, and the box says so before it is sent. The edit
form puts the colours on the faces' grid, one under each face. A name is
any text up to 40 characters; the agent is mentioned by a handle made from
it (`TEST Custom Domains` is `@TEST-Custom-Domains`). Without leaving its
conversation, its face opens a face-and-colour popover and its name and
what it is for are edited in place; its start page and reply box carry New
session's pickers (host, model, account, effort, permission), each pick
saving the agent. An agent runs
on this host or on a remote one, picked in its form with the host picker; the
account picker shows when the engine has more than one account there. A
remote agent's card and header name its host; while the host is offline they
say so and nothing can be sent. An agent belongs to the host it runs on: its
record and its tools are there (its memory, the agents it messages), and any
Mac that adds that host lists it, messages it and edits it; an agent here
reaches it by its handle and gets its answer back.

## Setup

```sh
yv iso up
yv iso seed
yv api '{"op":"agent.save","agent":{"name":"TEST-Reviewer","engine":"codex","model":"fake-fast","effort":"low","color":"violet","about":"TEST-reviews pull requests","instructions":"TEST-be terse","memory":"TEST-main is trunk"}}' --wait '{"op":"agent.saved"}' --save reviewer=agent.id
yv var set remote_port "$(yv iso up --name map-agents-remote --host-name TEST-agents-box | jq -r .iso.port)"
yv api '{"op":"host.add","name":"TEST-agents-box","kind":"direct","url":"ws://127.0.0.1:{{remote_port}}/ws"}' --wait '{"op":"hosts","hosts":[{"name":"TEST-agents-box","status":"connected"}]}' --save box='hosts[name=TEST-agents-box].id'
yv api '{"op":"account.add","engine":"codex","name":"TEST-Work","host":"{{box}}"}' --wait '{"op":"accounts","hostId":"{{box}}"}'
```

## Cleanup

```sh
yv iso down
yv iso down --name map-agents-remote || true
yv iso down --name map-agents-mac2 || true
```

## Recipes

### opencode-mate-bounds-history

OpenCode's last step reaches 200,000 tokens. The next ask keeps the same
conversation and memory but opens a fresh engine session with a brief recap.

The integration test runs a sandboxed yardd, replaying ACP usage messages
at the protocol boundary and checking four turns in the scripted engine log.

```sh
CARGO_BUILD_JOBS=2 cargo test -p yardd --test agents opencode_mate_refreshes_a_large_context_between_turns -- --exact
```

### cards-show-the-users-agents

The user's agent shows its mention name, what it is for and how it runs, and
has no message yet; there is no Scout. Its face blinks (its eyelids close), and
the drawn face stands alone: every gradient and clip it uses is inside its own
SVG, with no CSS variables (so it can become a Slack icon). At 390 px the page is
in the drawer and the cards stack inside the window.

```sh
yv drive new --viewport desktop --steps '[{"click":"role:button:New conversation options"},{"click":"role:menuitem:Manage mates"},{"expect":"role:heading:Mates"},{"expect":{"css":".agent-card","hasText":"@TEST-Reviewer"}},{"expect":{"css":".agent-card","hasText":"Fake Fast · Low · Ask first"}},{"expect":{"css":".agent-card","hasText":"No messages yet"}},{"expect":{"css":".agent-card","hasText":"Scout"},"count":0},{"eval":"document.querySelector(\".agent-card .face-lids\").getAnimations().map((a) => a.animationName).join()","equals":"face-blink"},{"eval":"(() => { const s = new XMLSerializer().serializeToString(document.querySelector(\".agent-card .agent-avatar svg\")); const ids = [...s.matchAll(/ id=\"([^\"]+)\"/g)].map((m) => m[1]); const refs = [...s.matchAll(/url\\(#([^)]+)\\)/g)].map((m) => m[1]); return refs.length > 0 && refs.every((r) => ids.includes(r)) && !/var\\(|currentColor/.test(s); })()","equals":true},{"shot":"cards"}]'
yv drive new --viewport mobile --steps '[{"click":"role:button:Open sessions"},{"click":"role:button:New conversation options"},{"click":"role:menuitem:Manage mates"},{"expect":"role:heading:Mates","inViewport":true},{"expect":{"css":".agent-card","hasText":"TEST-Reviewer"},"inViewport":true},{"eval":"document.documentElement.scrollWidth <= document.documentElement.clientWidth","equals":true},{"shot":"cards"}]'
```

### cards-in-a-row-line-up

Viewports: desktop
A two-line description does not push one card's status line and buttons below
its neighbours': cards in a row share its height, with the status line and
footer on the bottom edge (owner review of #383).

```sh
yv api '{"op":"agent.save","agent":{"name":"TEST-Short","engine":"codex","model":"fake-fast","effort":"low","about":"TEST-one line"}}' --wait '{"op":"agent.saved"}'
yv api '{"op":"agent.save","agent":{"name":"TEST-Long","engine":"codex","model":"fake-fast","effort":"low","about":"TEST-a description long enough to wrap onto a second line in a card of the agents grid"}}' --wait '{"op":"agent.saved"}'
yv drive agents --viewport desktop --steps '[{"expect":{"css":".agent-card","hasText":"TEST-Long"}},{"shot":"aligned"},{"eval":"(() => { const top = (el) => Math.round(el.getBoundingClientRect().top); const cards = [...document.querySelectorAll(\".agent-card\")]; const row = cards.filter((c) => Math.abs(top(c) - top(cards[0])) < 2); const about = new Set(row.map((c) => Math.round(c.querySelector(\".agent-about\")?.getBoundingClientRect().height ?? 0))); const status = new Set(row.map((c) => top(c.querySelector(\".automation-status\")))); const foot = new Set(row.map((c) => top(c.querySelector(\".automation-foot\")))); return row.length > 2 && about.size > 1 && status.size === 1 && foot.size === 1; })()","equals":true}]'
```

### agent-views-on-a-phone

Viewports: mobile
At 390 px an agent with no messages shows its empty conversation inside the
window.

```sh
yv drive agents --viewport mobile --steps '[{"click":"css:.agent-card[aria-label=\"TEST-Long\"] .agent-message"},{"expect":"role:heading:Message TEST-Long","inViewport":true},{"expect":"label:Message","inViewport":true},{"eval":"document.documentElement.scrollWidth <= document.documentElement.clientWidth","equals":true},{"shot":"empty-conversation"}]'
```

### colours-line-up-under-the-faces

The edit form's colours sit one under each face, at both widths (eight in a
row, four on a phone), and each swatch is round (owner review: the colour row
was misaligned and its dots squeezed into ovals).

```sh
yv drive agents --viewport desktop --steps '[{"click":"role:button:Edit: TEST-Reviewer"},{"expect":"role:group:Colour"},{"eval":"(() => { const xs = (sel) => [...document.querySelectorAll(sel)].map((e) => { const r = e.getBoundingClientRect(); return Math.round(r.left + r.width / 2); }); const d = document.querySelector(\".agent-swatch-dot\").getBoundingClientRect(); return JSON.stringify(xs(\".agent-face-option\")) === JSON.stringify(xs(\".agent-swatch\")) && d.width === d.height; })()","equals":true},{"shot":"form"},{"click":"role:button:Cancel"}]'
yv drive agents --viewport mobile --steps '[{"click":"role:button:Edit: TEST-Reviewer"},{"expect":"role:group:Colour"},{"eval":"(() => { const xs = (sel) => [...document.querySelectorAll(sel)].map((e) => { const r = e.getBoundingClientRect(); return Math.round(r.left + r.width / 2); }); const d = document.querySelector(\".agent-swatch-dot\").getBoundingClientRect(); return JSON.stringify(xs(\".agent-face-option\")) === JSON.stringify(xs(\".agent-swatch\")) && d.width === d.height && document.documentElement.scrollWidth <= document.documentElement.clientWidth; })()","equals":true},{"shot":"form"}]'
```

### at-mention-from-new-session-goes-to-the-agents-conversation

`@` offers the agents, filtered by what follows; Enter picks one. A message
that starts with the mention says where it goes, and Send opens the agent's
conversation instead of a new session. The engine got the preamble; the
thread shows only what was typed, and nothing new is in the sidebar.

```sh
yv drive new --viewport desktop --steps '[{"fill":"label:Message","value":"@test-r"},{"expect":"role:listbox:Mates"},{"expect":{"css":".mention-list .menu-item","hasText":"TEST-Reviewer"}},{"shot":"mention-list"},{"press":"Enter"},{"expect":"label:Message","value":"@TEST-Reviewer "},{"expect":"css:.mention-route","text":"Goes to TEST-Reviewer"},{"fill":"label:Message","value":"@TEST-Reviewer TEST-look at the diff"},{"press":"Enter"},{"expect":"css:.agent-bar","text":"TEST-Reviewer"},{"expect":"css:.agent-says","text":"TEST-Reviewer"},{"expect":{"css":".agent-says .msg-time"},"text":":"},{"expect":"css:.thread","text":"Echo: TEST-look at the diff"},{"expect":{"css":".thread","hasText":"The user'"'"'s message"},"count":0},{"expect":{"css":".session-row","hasText":"TEST-look at the diff"},"count":0},{"shot":"reviewer-conversation"}]'
yv state --expect '{"sessions":[{"title":"~TEST-look at the diff","agent":"{{reviewer}}"}]}'
```

### at-mention-in-a-session-goes-to-the-agents-conversation

In a coding session's reply box a leading `@Name` says the message goes to
that agent, not this session; sent, it opens the agent's conversation with
the message as its next turn. Escape closes only the list.

```sh
yv drive 'session:{{sid_echo}}' --viewport desktop --steps '[{"fill":"label:Message","value":"@TEST"},{"expect":"role:listbox:Mates"},{"press":"Escape"},{"expect":"role:listbox:Mates","count":0},{"expect":"css:.thread"},{"fill":"label:Message","value":"@TEST-Reviewer TEST-second ask"},{"expect":"css:.mention-route","text":"Goes to TEST-Reviewer, not this session"},{"shot":"routed"},{"press":"Enter"},{"expect":"css:.agent-bar","text":"TEST-Reviewer"},{"expect":"css:.thread","text":"Echo: TEST-second ask"},{"expect":"css:.thread","text":"Echo: TEST-look at the diff"}]'
```

### one-conversation-and-the-agents-mark

Every message to an agent lands in its one conversation. An answer the user
has not opened marks the individual agent row and its card, which quotes
it. The section heading stays clear of the blue unread dot. Opening the
conversation clears the agent's unread mark. (The drive forgets what this browser
has seen first, so every answer counts as new, as the sidebar recipes do.)

```sh
yv api '{"op":"agent.ask","agentId":"{{reviewer}}","text":"TEST-while you were away"}' --wait '{"op":"event","event":{"type":"turn_completed"}}' --save away=sessionId
yv api '{"op":"agent.ask","agentId":"{{reviewer}}","text":"TEST-one more","fresh":true}' --wait '{"op":"created"}' --save again=sessionId
test "$(yv var get away | jq -r .value)" = "$(yv var get again | jq -r .value)"
yv drive new --viewport desktop --steps '[{"eval":"(()=>{localStorage.setItem(\"yard.seen.since\",\"1\");localStorage.removeItem(\"yard.seen\");return 1})()"},{"reload":true},{"expect":"css:.agent-dms .dot-answered","count":0},{"expect":"css:.agent-dms .agent-row .mark-answered"},{"click":"role:button:New conversation options"},{"click":"role:menuitem:Manage mates"},{"expect":{"css":".agent-card[aria-label=\"TEST-Reviewer\"] .automation-status","hasText":"Answered"}},{"expect":{"css":".agent-card[aria-label=\"TEST-Reviewer\"] .automation-status","hasText":"Echo: TEST-one more"}},{"expect":"css:.agent-card[aria-label=\"TEST-Reviewer\"] .mark-answered"},{"shot":"answered"},{"click":"css:.agent-card[aria-label=\"TEST-Reviewer\"] .agent-message"},{"expect":"css:.thread","text":"TEST-while you were away"},{"expect":"css:.thread","text":"Echo: TEST-look at the diff"},{"click":"role:button:New conversation options"},{"click":"role:menuitem:Manage mates"},{"expect":"css:.agent-card[aria-label=\"TEST-Reviewer\"] .mark-done"},{"expect":"css:.agent-dms .agent-row .mark-answered","count":0}]'
yv drive new --viewport mobile --steps '[{"click":"role:button:Open sessions"},{"expect":"role:button:Mates"},{"expect":{"css":".session-row","hasText":"TEST-while you were away"},"count":0},{"shot":"drawer"}]'
```

### agent-row-read-actions

The sidebar menu marks an agent conversation unread or read. Its unread
badge is cleared by opening the conversation. The menu fits its actions on
desktop, and keeps 44 px touch targets in the drawer.

```sh
yv api '{"op":"agent.save","agent":{"name":"TEST-Action Agent","engine":"codex","model":"fake-fast","effort":"low"}}' --wait '{"op":"agent.saved"}' --save action_agent=agent.id
yv api '{"op":"agent.ask","agentId":"{{action_agent}}","text":"TEST-sidebar read state"}' --wait '{"op":"event","event":{"type":"turn_completed"}}'
steps='[
  {"click":"role:button:Actions for TEST-Action Agent"},
  {"expect":"role:menuitem:Mark as unread"},
  {"eval":"(() => { const menu = document.querySelector(\".sidebar-placement-menu\"); const item = menu.querySelector(\"[role=menuitem]\"); return menu.getBoundingClientRect().width <= 210 && item.getBoundingClientRect().height === (innerWidth <= 700 ? 44 : 34); })()","equals":true},
  {"shot":"agent-menu"},
  {"click":"role:menuitem:Mark as unread"},
  {"expect":{"css":".agent-row.unread","hasText":"TEST-Action Agent"}},
  {"click":"role:button:Actions for TEST-Action Agent"},
  {"click":"role:menuitem:Mark as read"},
  {"expect":{"css":".agent-row.unread","hasText":"TEST-Action Agent"},"count":0},
  {"click":"role:button:Actions for TEST-Action Agent"},
  {"click":"role:menuitem:Mark as unread"},
  {"click":{"css":".agent-row","hasText":"TEST-Action Agent"}},
  {"expect":"css:.thread","text":"Echo: TEST-sidebar read state"},
  {"eval":"Object.values(JSON.parse(localStorage.getItem(\"yard.seen\") || \"{}\")).includes(-1)","equals":false}
]'
yv drive new --viewport desktop --steps "$steps"
yv drive new --viewport mobile --steps "$(jq -cn --argjson steps "$steps" '[{"click":"role:button:Open sessions"}] + $steps')"
```

### agents-message-each-other-with-badges

An agent's `message_agent` call puts the message into the other agent's one
conversation, badged "From @Builder" with the sender's face; when that turn
ends its answer comes back into the sender's conversation, badged "Reply from
@Reviewer". The scripted Codex calls the real tools server (`yardd
agent-tools`) for a `[[tool NAME {json}]]` marker.

```sh
yv api '{"op":"agent.save","agent":{"name":"TEST-Builder","engine":"codex","model":"fake-fast","effort":"low","color":"orange","about":"TEST-builds things"}}' --wait '{"op":"agent.saved"}' --save builder=agent.id
yv api '{"op":"agent.ask","agentId":"{{builder}}","text":"[[tool message_agent {\"to\":\"TEST-Reviewer\",\"text\":\"TEST-check the build on main\"}]]"}' --wait '{"op":"event","event":{"type":"user_message","origin":{"kind":"agentReply","name":"TEST-Reviewer"}}}'
yv drive agents --viewport desktop --steps '[{"click":"css:.agent-card[aria-label=\"TEST-Reviewer\"] .agent-message"},{"expect":{"css":".origin-badge","hasText":"From @TEST-Builder"}},{"expect":"css:.origin-badge .agent-avatar"},{"expect":{"css":".user-message .bubble","hasText":"TEST-check the build on main"}},{"eval":"(() => { const b = document.querySelector(\".origin-badge\").getBoundingClientRect(); const m = document.querySelector(\".origin-badge + .bubble\").getBoundingClientRect(); return b.bottom <= m.top && Math.abs(b.right - m.right) <= 6; })()","equals":true},{"shot":"from-badge"},{"click":"role:button:New conversation options"},{"click":"role:menuitem:Manage mates"},{"click":"css:.agent-card[aria-label=\"TEST-Builder\"] .agent-message"},{"expect":{"css":".origin-badge","hasText":"Reply from @TEST-Reviewer"}},{"expect":"css:.thread","text":"Sent to @TEST-Reviewer (hop 1 of 3)"},{"shot":"reply-badge"}]'
yv drive agents --viewport mobile --steps '[{"click":"css:.agent-card[aria-label=\"TEST-Builder\"] .agent-message"},{"expect":{"css":".origin-badge","hasText":"Reply from @TEST-Reviewer"},"inViewport":true},{"eval":"document.documentElement.scrollWidth <= document.documentElement.clientWidth","equals":true},{"shot":"reply-badge"}]'
```

### an-agent-that-needs-you

An agent's `notify_owner` call shows an OS notification (recorded here) that
opens its conversation, and marks its card "Needs you · <message>" and the
Agents row with an amber dot until the user opens the conversation.

```sh
yv api '{"op":"agent.save","agent":{"name":"TEST-Pager","engine":"codex","model":"fake-fast","effort":"low","color":"rose","about":"TEST-watches the deploys"}}' --wait '{"op":"agent.saved"}' --save pager=agent.id
yv api '{"op":"agent.ask","agentId":"{{pager}}","text":"[[tool notify_owner {\"message\":\"TEST-the deploy needs your key\"}]]"}' --wait '{"op":"notify","title":"TEST-Pager needs you","body":"TEST-the deploy needs your key"}'
yv drive new --viewport desktop --steps '[{"expect":"css:.agent-dms .agent-row .mark-approval"},{"click":"role:button:New conversation options"},{"click":"role:menuitem:Manage mates"},{"expect":{"css":".agent-card[aria-label=\"TEST-Pager\"] .automation-status","hasText":"Needs you · TEST-the deploy needs your key"}},{"expect":"css:.agent-card[aria-label=\"TEST-Pager\"] .mark-approval .mark-bang"},{"shot":"needs-you"},{"click":"css:.agent-card[aria-label=\"TEST-Pager\"] .agent-message"},{"expect":"css:.agent-bar","text":"TEST-Pager"},{"click":"role:button:New conversation options"},{"click":"role:menuitem:Manage mates"},{"expect":{"css":".agent-card[aria-label=\"TEST-Pager\"] .automation-status","hasText":"Needs you"},"count":0},{"expect":"css:.agent-dms .agent-row .mark-approval","count":0}]'
yv api '{"op":"agent.ask","agentId":"{{pager}}","text":"[[tool notify_owner {\"message\":\"TEST-still need that key\"}]]"}' --wait '{"op":"notify","title":"TEST-Pager needs you"}'
yv drive new --viewport mobile --steps '[{"click":"role:button:Open sessions"},{"expect":"css:.agent-dms .agent-row .mark-approval"},{"wait":700},{"shot":"agents-mark"},{"click":"role:button:New conversation options"},{"click":"role:menuitem:Manage mates"},{"expect":{"css":".agent-card[aria-label=\"TEST-Pager\"] .automation-status","hasText":"Needs you · TEST-still need that key"}},{"eval":"document.documentElement.scrollWidth <= document.documentElement.clientWidth","equals":true},{"wait":700},{"shot":"needs-you"},{"click":"css:.agent-card[aria-label=\"TEST-Pager\"] .agent-message"},{"expect":"css:.agent-bar","text":"TEST-Pager"},{"click":"role:button:Open sessions"},{"expect":"css:.agent-dms .agent-row .mark-approval","count":0}]'
```

### an-agents-own-memory-shows-in-the-form

An agent's `remember` call adds a line to its memory: the thread shows a
"Remembered" step, and its form shows the new memory.

```sh
yv api '{"op":"agent.ask","agentId":"{{reviewer}}","text":"[[tool remember {\"text\":\"TEST-deploys go out on Fridays\"}]]"}' --wait '{"op":"agents","agents":[{"name":"TEST-Reviewer","memory":"TEST-main is trunk\nTEST-deploys go out on Fridays"}]}'
yv drive agents --viewport desktop --steps '[{"click":"role:button:Edit: TEST-Reviewer"},{"expect":"label:Memory","value":"TEST-main is trunk\nTEST-deploys go out on Fridays"},{"eval":"document.getElementById(\"agent-memory\").scrollIntoView({block:\"center\"}) ?? true","equals":true},{"wait":300},{"shot":"memory"}]'
yv drive agents --viewport mobile --steps '[{"click":"role:button:Edit: TEST-Reviewer"},{"expect":"label:Memory","value":"TEST-main is trunk\nTEST-deploys go out on Fridays"},{"eval":"document.documentElement.scrollWidth <= document.documentElement.clientWidth","equals":true},{"eval":"document.getElementById(\"agent-memory\").scrollIntoView({block:\"center\"}) ?? true","equals":true},{"wait":300},{"shot":"memory"}]'
```

### new-agent-sets-itself-up-in-its-conversation

Viewports: desktop
New agent opens no form: a new agent's conversation, greeting the user, with
ideas to start from. Its first message carries an `update_setup` marker, so
the scripted engine calls the real tool as a model would: the agent renames
and restyles itself, a note says what changed, and what it may not give
itself (more access, Slack) waits above the reply box. The setup note is
visible in the conversation and the tool call is inside Activity. Giving
it the access saves it.

```sh
yv drive agents --viewport desktop --steps '[{"click":"role:button:New mate"},{"expect":"role:heading:Hi! What should I do?"},{"expect":"role:group:Ideas"},{"expect":"css:.agent-form","count":0},{"expect":"css:.agent-bar","text":"New-agent"},{"expect":"css:.agent-start-face .agent-avatar-xl"},{"shot":"new-agent"},{"fill":"label:Message","value":"TEST-help me ship [[tool update_setup {\"name\":\"TEST-Helper\",\"about\":\"TEST-ships releases\",\"face\":\"bot\",\"color\":\"teal\",\"permission\":\"acceptEdits\",\"connect\":\"slack\"}]]"},{"press":"Enter"},{"expect":"css:.agent-bar","text":"TEST-Helper"},{"expect":{"css":".note","hasText":"New-agent is set up as @TEST-Helper"}},{"expect":"role:button:Activity"},{"expect":"css:.tool-row","count":0},{"click":"role:button:Activity"},{"expect":"css:.tool-row"},{"click":"role:button:Activity"},{"expect":"role:group:TEST-Helper asks"},{"expect":{"css":".agent-request","hasText":"join Slack"}},{"shot":"set-up"},{"click":"role:button:Give Accept edits"},{"expect":{"css":".agent-request","hasText":"Accept edits"},"count":0},{"expect":{"css":".note","hasText":"Gave TEST-Helper accept edits"}},{"click":"role:button:Not now"},{"expect":"role:group:TEST-Helper asks","count":0}]'
yv api '{"op":"agent.list"}' --wait '{"op":"agents"}' --expect '{"op":"agents","agents":[{"name":"TEST-Helper","about":"TEST-ships releases","face":"bot","color":"teal","permission":"acceptEdits"}]}'
```

### new-agent-on-a-phone

Viewports: mobile
At 390 px the new agent's greeting and box fit the window; Discard deletes an
agent nobody has written to and returns to the cards.

```sh
yv drive agents --viewport mobile --steps '[{"click":"role:button:New mate"},{"expect":"role:heading:Hi! What should I do?","inViewport":true},{"expect":"label:Message","inViewport":true},{"eval":"document.documentElement.scrollWidth <= document.documentElement.clientWidth","equals":true},{"shot":"new-agent"},{"click":"role:button:Discard"},{"expect":"role:heading:Mates"},{"expect":{"css":".agent-card","hasText":"Setting up"},"count":0}]'
```

### a-working-agent-looks-busy

Viewports: desktop
While its turn runs, the agent's face in its header and on its card bounces,
looks around and talks; Stop calms it.

```sh
yv drive agents --viewport desktop --steps '[{"click":"css:.agent-card[aria-label=\"TEST-Long\"] .agent-message"},{"fill":"label:Message","value":"[slow] TEST-take a while"},{"press":"Enter"},{"expect":"css:.agent-bar .agent-avatar.is-busy"},{"eval":"document.querySelector(\".agent-bar .face-mouth\").getAnimations().map((a) => a.animationName).join()","equals":"face-talk"},{"eval":"document.querySelector(\".agent-bar .face-bob\").getAnimations().map((a) => a.animationName).join()","equals":"face-busy"},{"click":"role:button:New conversation options"},{"click":"role:menuitem:Manage mates"},{"expect":"css:.agent-card[aria-label=\"TEST-Long\"] .agent-avatar.is-busy"},{"shot":"busy"},{"click":"css:.agent-card[aria-label=\"TEST-Long\"] .agent-message"},{"click":"role:button:Stop"},{"expect":"css:.agent-bar .agent-avatar.is-busy","count":0}]'
```

### edit-an-agent-in-the-form

The form says a name's problem by the name field (the foot of the form is
below the fold), takes a face and a colour, and Save mate goes back to the
agent's conversation.

```sh
yv api '{"op":"agent.save","agent":{"name":"TEST-Desk","engine":"codex","model":"fake-fast","effort":"low"}}' --wait '{"op":"agent.saved"}'
yv drive agents --viewport desktop --steps '[{"click":"role:button:Edit: TEST-Desk"},{"fill":"label:Name","value":"test-reviewer"},{"expect":"role:button:Save mate","enabled":false},{"expect":"css:.agent-form-name [role=alert]","text":"Another agent is already called test-reviewer.","inViewport":true},{"fill":"label:Name","value":"TEST a name far too long to read as one, really"},{"expect":"css:.agent-form-name [role=alert]","text":"At most 40 characters.","inViewport":true},{"fill":"label:Name","value":"TEST Front Desk"},{"expect":"css:.agent-form-name","text":"Mention it as @TEST-Front-Desk"},{"fill":"label:Name","value":"TEST-Desk"},{"expect":"css:.agent-form-name","text":"Mention it as @TEST-Desk"},{"click":"role:button:Colour: rose"},{"click":"role:button:Face: wink"},{"expect":"css:.agent-face-option[aria-pressed=\"true\"][aria-label=\"Face: wink\"]"},{"fill":"label:Instructions","value":"TEST-plan first"},{"shot":"form"},{"click":"role:button:Save mate"},{"expect":"css:.agent-bar","text":"TEST-Desk"}]'
yv drive agents --viewport mobile --steps '[{"click":"role:button:Edit: TEST-Desk"},{"click":"role:button:Colour: teal"},{"eval":"document.documentElement.scrollWidth <= document.documentElement.clientWidth","equals":true},{"shot":"form"},{"click":"role:button:Save mate"},{"expect":"css:.agent-bar","text":"TEST-Desk"}]'
yv api '{"op":"agent.list"}' --wait '{"op":"agents"}' --expect '{"op":"agents","agents":[{"name":"TEST-Desk","color":"teal","face":"wink","instructions":"TEST-plan first","permission":"ask"}]}'
```

### a-name-of-a-few-words-is-mentioned-by-its-handle

A name can have spaces and punctuation; the agent is `@mentioned` by a handle
made from it (`TEST Custom Domains` is `@TEST-Custom-Domains`). The card
shows the handle under the name; `@` and any word of the name offers it, with
its handle beside the name; picking it types the handle, and a message that
starts with it goes to the agent's conversation (owner, 2026-11-24: "display
names with spaces, dashes and whatever").

```sh
yv api '{"op":"agent.save","agent":{"name":"TEST Custom Domains","engine":"codex","model":"fake-fast","effort":"low","color":"teal","about":"TEST-checks custom domains"}}' --wait '{"op":"agent.saved"}' --expect '{"op":"agent.saved","agent":{"name":"TEST Custom Domains","handle":"TEST-Custom-Domains"}}' --save domains=agent.id
yv drive new --viewport desktop --steps '[{"fill":"label:Message","value":"@dom"},{"expect":{"css":".mention-list .menu-item","hasText":"TEST Custom Domains"}},{"expect":{"css":".mention-list .mention-handle","hasText":"@TEST-Custom-Domains"}},{"shot":"mention-list"},{"press":"Enter"},{"expect":"label:Message","value":"@TEST-Custom-Domains "},{"expect":"css:.mention-route","text":"Goes to TEST Custom Domains"},{"fill":"label:Message","value":"@TEST-Custom-Domains TEST-check x.dev"},{"press":"Enter"},{"expect":"css:.agent-bar","text":"TEST Custom Domains"},{"expect":"css:.thread","text":"Echo: TEST-check x.dev"},{"click":"role:button:New conversation options"},{"click":"role:menuitem:Manage mates"},{"expect":{"css":".agent-card[aria-label=\"TEST Custom Domains\"]","hasText":"@TEST-Custom-Domains"}},{"shot":"card"}]'
yv drive agents --viewport mobile --steps '[{"eval":"document.querySelector(\".agent-card[aria-label=\\\"TEST Custom Domains\\\"]\").scrollIntoView({block:\"center\"}) ?? true","equals":true},{"expect":{"css":".agent-card[aria-label=\"TEST Custom Domains\"]","hasText":"@TEST-Custom-Domains"},"inViewport":true},{"eval":"document.documentElement.scrollWidth <= document.documentElement.clientWidth","equals":true},{"shot":"card"}]'
```

### face-name-and-what-it-is-for-change-in-place

In an agent's header the face opens a small popover of faces and colours,
saved as they are picked, its own face showing the pick; the name and what
it is for become a field when clicked: Enter saves, Escape cancels, and a
problem is said under the field, which stays open. A new name gets a new
handle. On a phone, a new agent's large face and its name in the header do
the same, and a name of its own ends its setup; what it is for is changed on
its start page (Edit stays for the rest).

```sh
yv drive agents --viewport desktop --steps '[{"click":"css:.agent-card[aria-label=\"TEST Custom Domains\"] .agent-message"},{"click":"role:button:Face and colour of TEST Custom Domains"},{"expect":"role:dialog:Face and colour of TEST Custom Domains"},{"click":"role:button:Colour: rose"},{"click":"role:button:Face: glasses"},{"expect":"css:.agent-look-grid .agent-swatch[aria-pressed=\"true\"][aria-label=\"Colour: rose\"]"},{"expect":"css:.agent-look-grid .agent-look-option[aria-pressed=\"true\"][aria-label=\"Face: glasses\"]"},{"shot":"look"},{"press":"Escape"},{"expect":"role:dialog:Face and colour of TEST Custom Domains","count":0},{"click":{"css":".agent-bar-name .in-place"}},{"fill":"label:Rename","value":"test-reviewer"},{"press":"Enter"},{"expect":"css:.in-place-problem","text":"Another agent is already called test-reviewer."},{"expect":"label:Rename"},{"shot":"rename-problem"},{"press":"Escape"},{"expect":"label:Rename","count":0},{"expect":"css:.agent-bar-name","text":"TEST Custom Domains"},{"click":{"css":".agent-bar-name .in-place"}},{"fill":"label:Rename","value":"TEST Domain Desk"},{"press":"Enter"},{"expect":"css:.agent-bar-name","text":"TEST Domain Desk"},{"click":{"css":".agent-bar-about .in-place"}},{"fill":"label:What it is for","value":"TEST-watches the custom domains"},{"press":"Enter"},{"expect":"css:.agent-bar-about","text":"TEST-watches the custom domains"},{"shot":"renamed"}]'
yv api '{"op":"agent.list"}' --wait '{"op":"agents"}' --expect '{"op":"agents","agents":[{"id":"{{domains}}","name":"TEST Domain Desk","handle":"TEST-Domain-Desk","about":"TEST-watches the custom domains","color":"rose","face":"glasses"}]}'
yv drive agents --viewport mobile --steps '[{"click":"role:button:New mate"},{"expect":"role:heading:Hi! What should I do?","inViewport":true},{"click":{"css":".agent-start-face .agent-face-button"}},{"expect":"role:dialog:Face and colour of New-agent","inViewport":true},{"click":"role:button:Colour: green"},{"expect":"css:.agent-look-grid .agent-swatch[aria-pressed=\"true\"][aria-label=\"Colour: green\"]"},{"eval":"document.documentElement.scrollWidth <= document.documentElement.clientWidth","equals":true},{"shot":"look"},{"press":"Escape"},{"click":{"css":".agent-bar-name .in-place"}},{"fill":"label:Rename","value":"TEST Phone Helper"},{"press":"Enter"},{"expect":"role:heading:Message TEST Phone Helper","inViewport":true},{"click":{"css":".agent-start-about .in-place"}},{"fill":"label:What it is for","value":"TEST-helps from the phone"},{"press":"Enter"},{"expect":"css:.agent-start-about","text":"TEST-helps from the phone"},{"eval":"document.documentElement.scrollWidth <= document.documentElement.clientWidth","equals":true},{"shot":"set-up-by-hand"}]'
yv api '{"op":"agent.list"}' --wait '{"op":"agents"}' --expect '{"op":"agents","agents":[{"name":"TEST Phone Helper","handle":"TEST-Phone-Helper","about":"TEST-helps from the phone","color":"green"}]}'
```

### the-boxs-pickers-save-the-agent

An agent's start page and its conversation's reply box have New session's
pickers (model, effort, permission; the account where the engine has more
than one; the host): a pick saves the agent at once, and its conversation
follows it. On a phone they fold into "Mate setup", as New session's do.

```sh
yv api '{"op":"agent.save","agent":{"name":"TEST Pickers","engine":"codex","model":"fake-fast","effort":"low"}}' --wait '{"op":"agent.saved"}' --save pickers=agent.id
yv drive agents --viewport desktop --steps '[{"click":"css:.agent-card[aria-label=\"TEST Pickers\"] .agent-message"},{"expect":"role:heading:Message TEST Pickers"},{"click":"role:button:Effort Low"},{"click":{"css":"[role=menuitemradio]","hasText":"High"}},{"expect":"role:button:Effort High"},{"click":"role:button:Ask first"},{"click":{"css":"[role=menuitemradio]","hasText":"Plan only"}},{"expect":"css:.composer .permission","text":"Plan only"},{"shot":"start-pickers"}]'
yv api '{"op":"agent.list"}' --wait '{"op":"agents"}' --expect '{"op":"agents","agents":[{"id":"{{pickers}}","effort":"high","permission":"plan"}]}'
yv drive agents --viewport desktop --steps '[{"click":"css:.agent-card[aria-label=\"TEST Domain Desk\"] .agent-message"},{"expect":"css:.thread","text":"Echo: TEST-check x.dev"},{"click":"role:button:Ask first"},{"click":{"css":"[role=menuitemradio]","hasText":"Accept edits"}},{"expect":"css:.composer .permission","text":"Accept edits"},{"shot":"reply-box-pickers"}]'
yv api '{"op":"agent.list"}' --wait '{"op":"agents"}' --expect '{"op":"agents","agents":[{"id":"{{domains}}","permission":"acceptEdits"}]}'
yv state --expect '{"sessions":[{"agent":"{{domains}}","permission":"acceptEdits"}]}'
yv drive agents --viewport mobile --steps '[{"click":"css:.agent-card[aria-label=\"TEST Pickers\"] .agent-message"},{"click":{"css":".composer-setup"}},{"expect":"role:dialog:Mate setup","inViewport":true},{"shot":"agent-setup"},{"click":{"css":".setup-options .permission"}},{"click":{"css":"[role=menuitemradio]","hasText":"Ask first"}},{"eval":"document.documentElement.scrollWidth <= document.documentElement.clientWidth","equals":true}]'
yv api '{"op":"agent.list"}' --wait '{"op":"agents"}' --expect '{"op":"agents","agents":[{"id":"{{pickers}}","permission":"ask"}]}'
```

### add-to-slack-walks-through-the-tokens

Add to Slack, in an agent's header, opens the steps for its own Slack app:
the configuration token first, with where to get it. A pasted Access Token is
told apart from the Refresh Token before anything reaches Slack (the rest of
the flow is in slack.md, against the fake). The refusal is the point, hence
--allow-errors.

```sh
yv drive agents --viewport desktop --allow-errors --steps '[{"click":"css:.agent-card[aria-label=\"TEST-Desk\"] .agent-message"},{"click":"role:button:Add to Slack"},{"expect":"role:dialog:Add TEST-Desk to Slack"},{"expect":"role:link:Get config token"},{"expect":{"css":".slack-progress li[aria-current=\"step\"]","hasText":"Token"}},{"fill":"label:Configuration refresh token","value":"xoxe.xoxp-1-TEST"},{"click":"role:button:Create Slack app"},{"expect":"role:alert","text":"That is the Access Token"},{"shot":"slack-token"}]'
yv drive agents --viewport mobile --steps '[{"click":"css:.agent-card[aria-label=\"TEST-Desk\"] .agent-message"},{"click":"role:button:Add to Slack"},{"expect":"role:dialog:Add TEST-Desk to Slack"},{"expect":"label:Configuration refresh token","inViewport":true},{"eval":"document.documentElement.scrollWidth <= document.documentElement.clientWidth","equals":true},{"shot":"slack-token"}]'
```

### switchys-address-lands-on-the-agents

The old `#/assistant` (bookmarks, the Mac app's history) opens the Agents
page; Cmd-K finds it by Switchy's name and lists each agent, which opens its
conversation.

Viewports: desktop

```sh
yv drive new --viewport desktop --steps '[{"eval":"location.hash = \"#/assistant\"; true","equals":true},{"expect":"role:heading:Mates"},{"press":"Control+k"},{"fill":"role:combobox:Search sessions, pages and Slack","value":"switchy"},{"expect":{"css":".navigation-option","hasText":"Mates"}},{"press":"Enter"},{"expect":"role:heading:Mates"},{"press":"Control+k"},{"fill":"role:combobox:Search sessions, pages and Slack","value":"reviewer"},{"expect":{"css":".navigation-option","hasText":"TEST-Reviewer"}},{"click":{"css":".navigation-option","hasText":"TEST-reviews pull requests"}},{"expect":"css:.agent-bar","text":"TEST-Reviewer"}]'
```

### deleting-an-agent-deletes-its-conversation

Delete asks once more and says the conversation goes too.

Viewports: desktop

```sh
yv drive agents --viewport desktop --steps '[{"click":"role:button:Edit: TEST-Reviewer"},{"click":"role:button:Delete mate"},{"expect":"css:.automation-form","text":"Its conversation goes too."},{"click":"role:button:Confirm delete"},{"expect":"css:.agent-card[aria-label=\"TEST-Reviewer\"]","count":0}]'
yv api '{"op":"session.open","sessionId":"{{away}}"}' --wait '{"op":"history"}' --expect '{"op":"history","events":[]}'
```

### form-host-and-account-pickers

The form's Where and how card starts with the host picker (as on New
session). This host has one account per engine, so there is no account picker;
TEST-agents-box has two Codex accounts, so picking it and a Codex model
shows the account picker, and the
explanation names the host. Saved, the card's how-it-runs line starts with
the host after a cloud and names the account. (New agent opens a
conversation, not a form: the agents are made with `yv api` and edited.)

```sh
yv api '{"op":"agent.save","agent":{"name":"TEST-Remote","engine":"claude","model":"claude-haiku-5-5","effort":"low"}}' --wait '{"op":"agent.saved"}'
yv api '{"op":"agent.save","agent":{"name":"TEST-Phone-far","engine":"claude","model":"claude-haiku-5-5","effort":"low"}}' --wait '{"op":"agent.saved"}'
yv drive agents --viewport desktop --steps '[{"click":"role:button:Edit: TEST-Remote"},{"eval":"document.querySelector(\".agent-form-foot\").previousElementSibling.scrollIntoView({block:\"end\"}); true","equals":true},{"expect":"css:.agent-form .account-trigger","count":0},{"click":{"css":".agent-form-where .chip","nth":0}},{"click":{"css":".picker-item","hasText":"TEST-agents-box"}},{"expect":"css:.agent-form-card-head:has(#agent-form-where) p","text":"It works in a folder of its own on TEST-agents-box."},{"click":{"css":".agent-form-where button[aria-label^=\"Model\"]"}},{"click":{"css":".picker-fold","hasText":"Codex"}},{"click":{"role":"button","name":"Fake Fast","exact":true}},{"press":"Escape"},{"expect":"css:.agent-form .account-trigger","text":"Codex · Default"},{"click":"css:.agent-form .account-trigger"},{"click":{"css":".account-option","hasText":"TEST-Work"}},{"expect":"css:.agent-form .account-trigger","text":"Codex · TEST-Work"},{"shot":"form"},{"click":"role:button:Save mate"},{"expect":"css:.agent-bar","text":"TEST-agents-box"},{"click":"role:button:New conversation options"},{"click":"role:menuitem:Manage mates"},{"expect":{"css":".agent-card[aria-label=\"TEST-Remote\"] .agent-runs-remote","hasText":"TEST-agents-box · Fake Fast · TEST-Work"}},{"shot":"saved"}]'
yv drive agents --viewport mobile --steps '[{"click":"role:button:Edit: TEST-Phone-far"},{"eval":"document.querySelector(\".agent-form-foot\").previousElementSibling.scrollIntoView({block:\"end\"}); true","equals":true},{"click":{"css":".agent-form-where .chip","nth":0}},{"click":{"css":".picker-item","hasText":"TEST-agents-box"}},{"click":{"css":".agent-form-where button[aria-label^=\"Model\"]"}},{"click":{"css":".picker-fold","hasText":"Codex"}},{"click":{"role":"button","name":"Fake Fast","exact":true}},{"press":"Escape"},{"expect":"css:.agent-form .account-trigger","text":"Codex · Default"},{"eval":"document.documentElement.scrollWidth <= document.documentElement.clientWidth","equals":true},{"shot":"form"},{"click":"role:button:Cancel"},{"expect":"css:.agent-bar","text":"TEST-Phone-far"}]'
yv api '{"op":"agent.list"}' --wait '{"op":"agents"}' --expect '{"op":"agents","agents":[{"name":"TEST-Remote","host":"{{box}}"}]}'
```

### a-mention-reaches-an-agent-on-a-remote-host

Viewports: desktop
A leading `@Name` of an agent on a remote host goes to its conversation
there: its header names the host, and its answer comes back through the
hub. The conversation is not a sidebar row; the card quotes the answer
under the cloud line.

```sh
yv drive new --viewport desktop --steps '[{"fill":"label:Message","value":"@TEST-Remote TEST-hello box"},{"expect":"css:.mention-route","text":"Goes to TEST-Remote"},{"press":"Enter"},{"expect":"css:.agent-bar","text":"TEST-agents-box"},{"expect":"css:.thread","text":"Echo: TEST-hello box"},{"expect":{"css":".session-row","hasText":"TEST-hello box"},"count":0},{"shot":"remote-conversation"},{"click":"role:button:New conversation options"},{"click":"role:menuitem:Manage mates"},{"expect":{"css":".agent-card[aria-label=\"TEST-Remote\"] .automation-status","hasText":"Echo: TEST-hello box"}},{"shot":"remote-card"}]'
```

### a-remote-agents-conversation-on-a-phone

Viewports: mobile
At 390 px the remote agent's conversation keeps its host in the header and
takes a reply in the same thread.

```sh
yv drive agents --viewport mobile --steps '[{"click":"css:.agent-card[aria-label=\"TEST-Remote\"] .agent-message"},{"expect":"css:.agent-bar","text":"TEST-agents-box"},{"fill":"label:Message","value":"TEST-from the phone"},{"press":"Enter"},{"expect":"css:.thread","text":"Echo: TEST-from the phone"},{"eval":"document.documentElement.scrollWidth <= document.documentElement.clientWidth","equals":true},{"shot":"remote-conversation"}]'
```

### a-hosts-agents-tools-act-on-its-host

An agent on a remote host belongs to it, and so do its tools: its
`remember` lands in its record there (its form here shows it), and its
`notify_owner` reaches this window and marks its card until the
conversation is opened. An agent on this host messages it by its handle,
and its answer, made on the remote, comes back here.

```sh
yv api '{"op":"agent.list"}' --wait '{"op":"agents"}' --save 'far=agents[name=TEST-Remote].id,builder=agents[name=TEST-Builder].id'
yv api '{"op":"agent.ask","agentId":"{{far}}","text":"[[tool remember {\"text\":\"TEST-the box builds nightly\"}]] [[tool notify_owner {\"message\":\"TEST-the box needs a reboot\"}]]"}' --wait '{"op":"notify","title":"TEST-Remote needs you","body":"TEST-the box needs a reboot"}'
yv api '{"op":"agent.list"}' --wait '{"op":"agents"}' --expect '{"op":"agents","agents":[{"name":"TEST-Remote","memory":"TEST-the box builds nightly"}]}'
yv api '{"op":"agent.ask","agentId":"{{builder}}","text":"[[tool message_agent {\"to\":\"TEST-Remote\",\"text\":\"TEST-is the build green?\"}]]"}' --wait '{"op":"event","event":{"type":"user_message","origin":{"kind":"agentReply","name":"TEST-Remote"}}}'
yv drive new --viewport desktop --steps '[{"expect":"css:.agent-dms .agent-row .mark-approval"},{"click":"role:button:New conversation options"},{"click":"role:menuitem:Manage mates"},{"expect":{"css":".agent-card[aria-label=\"TEST-Remote\"] .automation-status","hasText":"Needs you · TEST-the box needs a reboot"}},{"expect":"css:.agent-card[aria-label=\"TEST-Remote\"] .mark-approval .mark-bang"},{"shot":"remote-needs-you"},{"click":"css:.agent-card[aria-label=\"TEST-Remote\"] .agent-message"},{"expect":"css:.agent-bar","text":"TEST-agents-box"},{"expect":{"css":".origin-badge","hasText":"From @TEST-Builder"}},{"expect":{"css":".user-message .bubble","hasText":"TEST-is the build green?"}},{"shot":"remote-message"},{"click":"role:button:New conversation options"},{"click":"role:menuitem:Manage mates"},{"expect":{"css":".agent-card[aria-label=\"TEST-Remote\"] .automation-status","hasText":"Needs you"},"count":0},{"click":"css:.agent-card[aria-label=\"TEST-Builder\"] .agent-message"},{"expect":{"css":".origin-badge","hasText":"Reply from @TEST-Remote"}},{"expect":"css:.thread","text":"Sent to @TEST-Remote (hop 1 of 3)"},{"shot":"reply-here"},{"click":"role:button:New conversation options"},{"click":"role:menuitem:Manage mates"},{"click":"role:button:Edit: TEST-Remote"},{"expect":"label:Memory","value":"TEST-the box builds nightly"},{"click":"role:button:Cancel"}]'
yv api '{"op":"agent.ask","agentId":"{{far}}","text":"[[tool notify_owner {\"message\":\"TEST-still needs that reboot\"}]]"}' --wait '{"op":"notify","title":"TEST-Remote needs you"}'
yv drive new --viewport mobile --steps '[{"click":"role:button:Open sessions"},{"expect":"css:.agent-dms .agent-row .mark-approval"},{"click":"role:button:New conversation options"},{"click":"role:menuitem:Manage mates"},{"expect":{"css":".agent-card[aria-label=\"TEST-Remote\"] .automation-status","hasText":"Needs you · TEST-still needs that reboot"}},{"eval":"document.documentElement.scrollWidth <= document.documentElement.clientWidth","equals":true},{"eval":"document.querySelector(\".agent-card[aria-label=\\\"TEST-Remote\\\"]\").scrollIntoView({block:\"center\"}) ?? true","equals":true},{"wait":700},{"shot":"remote-needs-you"},{"click":"css:.agent-card[aria-label=\"TEST-Remote\"] .agent-message"},{"expect":{"css":".origin-badge","hasText":"From @TEST-Builder"}},{"eval":"document.documentElement.scrollWidth <= document.documentElement.clientWidth","equals":true},{"shot":"remote-message"},{"click":"role:button:Open sessions"},{"expect":"css:.agent-dms .agent-row .mark-approval","count":0}]'
```

### a-second-mac-lists-the-hosts-agents

Another Mac (a second hub) that adds the same host lists that host's agents
with its own, each naming the host, and opens and messages them: the agent
lives on the host, not on the Mac that made it.

```sh
yv iso up --name map-agents-mac2 --host-name TEST-second-mac
yv api '{"op":"host.add","name":"TEST-agents-box","kind":"direct","url":"ws://127.0.0.1:'"$(v remote_port)"'/ws"}' --iso map-agents-mac2 --wait '{"op":"hosts","hosts":[{"name":"TEST-agents-box","status":"connected"}]}'
yv api '{"op":"agent.list"}' --iso map-agents-mac2 --wait '{"op":"agents"}' --expect '{"op":"agents","agents":[{"name":"TEST-Remote","memory":"TEST-the box builds nightly"}]}' --save far2='agents[name=TEST-Remote].id'
yv drive agents --iso map-agents-mac2 --viewport desktop --steps '[{"expect":{"css":".agent-card[aria-label=\"TEST-Remote\"] .agent-runs-remote","hasText":"TEST-agents-box"}},{"expect":{"css":".agent-card","hasText":"TEST-Reviewer"},"count":0},{"shot":"second-mac-agents"},{"click":"css:.agent-card[aria-label=\"TEST-Remote\"] .agent-message"},{"expect":"css:.agent-bar","text":"TEST-agents-box"},{"expect":{"css":".user-message .bubble","hasText":"TEST-is the build green?"}},{"fill":"label:Message","value":"TEST-from the second Mac"},{"press":"Enter"},{"expect":"css:.thread","text":"Echo: TEST-from the second Mac"},{"shot":"second-mac-conversation"}]'
yv drive agents --iso map-agents-mac2 --viewport mobile --steps '[{"expect":{"css":".agent-card[aria-label=\"TEST-Remote\"] .agent-runs-remote","hasText":"TEST-agents-box"}},{"eval":"document.documentElement.scrollWidth <= document.documentElement.clientWidth","equals":true},{"shot":"second-mac-agents"},{"click":"role:button:Open sessions"},{"expect":{"css":".agent-dms .session-row","hasText":"TEST-Remote"}},{"shot":"second-mac-sidebar"}]'
```

### moving-an-agent-says-what-happens-to-its-conversation

Picking another host for an agent with a conversation says, before saving,
that the conversation stays readable where it is and the next message
starts a new one on the new host with its notes and the latest messages.

```sh
yv drive agents --viewport desktop --steps '[{"click":"role:button:Edit: TEST-Remote"},{"eval":"document.querySelector(\".agent-form-foot\").previousElementSibling.scrollIntoView({block:\"end\"}); true","equals":true},{"click":{"css":".agent-form-where .chip","hasText":"TEST-agents-box"}},{"click":{"css":".picker-item","nth":0}},{"expect":"css:.agent-form-card-head:has(#agent-form-where) p","text":"Its conversation stays on TEST-agents-box, readable. The next message starts a new one on"},{"shot":"move-note"},{"click":"role:button:Cancel"}]'
yv drive agents --viewport mobile --steps '[{"click":"role:button:Edit: TEST-Remote"},{"eval":"document.querySelector(\".agent-form-foot\").previousElementSibling.scrollIntoView({block:\"end\"}); true","equals":true},{"click":{"css":".agent-form-where .chip","hasText":"TEST-agents-box"}},{"click":{"css":".picker-item","nth":0}},{"expect":"css:.agent-form-card-head:has(#agent-form-where) p","text":"Its conversation stays on TEST-agents-box, readable."},{"eval":"document.documentElement.scrollWidth <= document.documentElement.clientWidth","equals":true},{"shot":"move-note"},{"click":"role:button:Cancel"}]'
```

### a-host-picked-in-the-box

The host picker sits under a new agent's box, as on New session, and in a
conversation's reply box. Before the first message a pick just moves the
agent; after it, the box first says that the conversation stays where it is
and the next message starts one on the new host, and Keep it here changes
nothing.

```sh
yv drive agents --viewport desktop --steps '[{"click":"css:.agent-card[aria-label=\"TEST Domain Desk\"] .agent-message"},{"click":{"css":".composer .chip"}},{"click":{"css":".picker-item","hasText":"TEST-agents-box"}},{"expect":"role:group:Move TEST Domain Desk","text":"Its conversation stays on"},{"expect":"role:button:Move to TEST-agents-box"},{"shot":"move-asks-first"},{"click":"role:button:Keep it here"},{"expect":"role:group:Move TEST Domain Desk","count":0}]'
yv api '{"op":"agent.list"}' --wait '{"op":"agents"}' --expect '{"op":"agents","agents":[{"id":"{{domains}}","host":"local"}]}'
yv drive agents --viewport mobile --steps '[{"click":"css:.agent-card[aria-label=\"TEST Pickers\"] .agent-message"},{"click":{"css":".new-chips .chip"}},{"click":{"css":".picker-item","hasText":"TEST-agents-box"}},{"expect":{"css":".new-chips .chip","hasText":"TEST-agents-box"}},{"expect":"css:.agent-bar","text":"TEST-agents-box"},{"eval":"document.documentElement.scrollWidth <= document.documentElement.clientWidth","equals":true},{"shot":"moved"}]'
yv api '{"op":"agent.list"}' --wait '{"op":"agents"}' --expect '{"op":"agents","agents":[{"id":"{{box}}~{{pickers}}","host":"{{box}}"}]}'
```

### a-remote-agents-host-offline

While its host is down, the card says so instead of a stale state, the
conversation's header and dock say messages can't be sent (Send is
disabled), and Edit cannot save. Runs last: it stops the remote.

```sh
yv iso down --name map-agents-remote
yv drive agents --viewport desktop --steps '[{"expect":{"css":".agent-card[aria-label=\"TEST-Remote\"] .automation-status","hasText":"TEST-agents-box is offline"}},{"shot":"offline-card"},{"click":"css:.agent-card[aria-label=\"TEST-Remote\"] .agent-message"},{"expect":"css:.agent-bar","text":"offline"},{"expect":"css:.offline-note","text":"TEST-Remote runs on TEST-agents-box, which is offline"},{"expect":"placeholder:Offline"},{"expect":"role:button:Send","enabled":false},{"shot":"offline-conversation"},{"goto":"agents"},{"click":"role:button:Edit: TEST-Remote"},{"expect":"role:button:Save mate","enabled":false},{"expect":"css:.agent-form-card-head:has(#agent-form-where) p","text":"TEST-agents-box is offline"}]'
yv drive agents --viewport mobile --steps '[{"expect":{"css":".agent-card[aria-label=\"TEST-Remote\"] .automation-status","hasText":"TEST-agents-box is offline"}},{"click":"css:.agent-card[aria-label=\"TEST-Remote\"] .agent-message"},{"expect":"css:.offline-note","text":"which is offline"},{"eval":"document.documentElement.scrollWidth <= document.documentElement.clientWidth","equals":true},{"shot":"offline-conversation"}]'
yv api '{"op":"agent.list"}' --wait '{"op":"agents"}' --save remote_agent='agents[name=TEST-Remote].id'
yv api '{"op":"agent.ask","agentId":"{{remote_agent}}","text":"TEST-anyone there?"}' --wait '{"op":"error"}' --expect '{"op":"error","message":"~which is offline. Your message was not sent."}'
```

### agents-in-the-sidebar

Mates are listed in the sidebar like direct messages: a "Mates" section,
the list's first, with each agent's face and name in the session rows' style.
A row opens the agent's conversation and is highlighted there; a working
agent shows the same badge as a working session. On a phone they are in the
drawer, inside the window.

```sh
yv drive new --viewport desktop --steps '[{"expect":"role:group:Mates"},{"expect":{"css":".agent-dms .session-row","hasText":"TEST-Builder"}},{"expect":{"css":".agent-dms .session-row .agent-avatar"}},{"eval":"document.querySelector(\".session-list\").firstElementChild.classList.contains(\"agent-dms\")","equals":true},{"click":{"css":".agent-dms .session-row","hasText":"TEST-Builder"}},{"expect":"css:.agent-bar","text":"TEST-Builder"},{"expect":{"css":".agent-dms .session-row.active","hasText":"TEST-Builder"}},{"shot":"sidebar"}]'
yv drive new --viewport mobile --steps '[{"click":"role:button:Open sessions"},{"wait":500},{"expect":{"css":".agent-dms .session-row","hasText":"TEST-Builder"},"inViewport":true},{"eval":"document.documentElement.scrollWidth <= document.documentElement.clientWidth","equals":true},{"shot":"drawer"}]'
```

### a-mates-answers-are-bubbles-in-its-colour

A mate's conversation reads as a chat, smaller than a coding session: each
of its answers is a bubble in the mate’s accent on the left. Inline code, code blocks and
links stay readable inside it. Type is smaller than in a session (13 px against
14 px). The message on the right is the usual session grey with dark text. A coding session's answers are unchanged: no bubble, 14 px. On
a phone the bubbles fit the window.

```sh
yv api '{"op":"agent.save","agent":{"name":"TEST-Sunny","engine":"codex","model":"fake-fast","effort":"low","color":"amber"}}' --wait '{"op":"agent.saved"}' --save sunny=agent.id
yv api '{"op":"agent.save","agent":{"name":"TEST-Night","engine":"codex","model":"fake-fast","effort":"low","color":"violet"}}' --wait '{"op":"agent.saved"}' --save night=agent.id
yv api '{"op":"agent.ask","agentId":"{{sunny}}","text":"TEST-sunny says hi, see \u0060npm test\u0060 and https://example.com/TEST\n\n\u0060\u0060\u0060\nTEST-block line\n\u0060\u0060\u0060\n\n[TEST missing file](TEST-mate-gone.csv)"}' --wait '{"op":"event","event":{"type":"turn_completed"}}'
yv api '{"op":"agent.ask","agentId":"{{night}}","text":"TEST-night says hi"}' --wait '{"op":"event","event":{"type":"turn_completed"}}'
# Sent terminal output has its own paper background, so it needs its own ink.
yv drive agents --steps '[{"click":"css:.agent-card[aria-label=\"TEST-Sunny\"] .agent-message"},{"expect":"css:.mate-thread .bubble-code","text":"TEST-block line"},{"eval":"(() => { const s = getComputedStyle(document.querySelector(\".mate-thread .bubble-code\")); return [s.color, s.backgroundColor].join(\"|\"); })()","equals":"rgb(26, 26, 26)|rgb(255, 255, 255)"},{"shot":"sent-code"}]'
yv drive agents --viewport desktop --steps '[{"click":"css:.agent-card[aria-label=\"TEST-Sunny\"] .agent-message"},{"expect":"css:.mate-bubble","text":"Echo: TEST-sunny says hi"},{"eval":"(() => { const b = document.querySelector(\".mate-bubble\"); const s = getComputedStyle(b); const col = document.querySelector(\".thread .column\").getBoundingClientRect(); const r = b.getBoundingClientRect(); const u = document.querySelector(\".thread .bubble\"); return [s.getPropertyValue(\"--mate-bubble-fill\").trim(), s.color, getComputedStyle(b.querySelector(\".prose\")).fontSize, getComputedStyle(b.querySelector(\".prose code\")).color, getComputedStyle(b.querySelector(\".prose code\")).backgroundColor, getComputedStyle(b.querySelector(\".code\")).color, getComputedStyle(b.querySelector(\".prose a\")).color, Math.abs(r.left - col.left) < 2 && r.right < col.right - 40, getComputedStyle(u).backgroundColor, u.getBoundingClientRect().right > col.right - 2].join(\"|\"); })()","equals":"#975a00|rgb(255, 255, 255)|13px|rgb(255, 255, 255)|rgba(0, 0, 0, 0)|rgb(26, 26, 26)|rgb(255, 255, 255)|true|rgb(243, 243, 243)|true"},{"shot":"light-mate"}]'
yv drive agents --viewport desktop --steps '[{"click":"css:.agent-card[aria-label=\"TEST-Night\"] .agent-message"},{"expect":"css:.mate-bubble","text":"Echo: TEST-night says hi"},{"eval":"(() => { const s = getComputedStyle(document.querySelector(\".mate-bubble\")); return [s.getPropertyValue(\"--mate-bubble-fill\").trim(), s.color].join(\"|\"); })()","equals":"#7548ce|rgb(255, 255, 255)"},{"shot":"dark-mate"}]'
yv drive 'session:{{sid_echo}}' --viewport desktop --steps '[{"expect":"css:.thread .prose"},{"expect":"css:.mate-bubble","count":0},{"eval":"getComputedStyle(document.querySelector(\".thread .prose\")).fontSize","equals":"14px"}]'
yv drive agents --viewport mobile --steps '[{"click":"css:.agent-card[aria-label=\"TEST-Sunny\"] .agent-message"},{"expect":"css:.mate-bubble","text":"Echo: TEST-sunny says hi","inViewport":true},{"eval":"(() => { const r = document.querySelector(\".mate-bubble\").getBoundingClientRect(); return r.left >= 0 && r.right <= document.documentElement.clientWidth && document.documentElement.scrollWidth <= document.documentElement.clientWidth; })()","equals":true},{"shot":"light-mate"}]'
yv drive agents --viewport mobile --steps '[{"click":"css:.agent-card[aria-label=\"TEST-Night\"] .agent-message"},{"expect":"css:.mate-bubble","text":"Echo: TEST-night says hi","inViewport":true},{"eval":"getComputedStyle(document.querySelector(\".mate-bubble\")).color","equals":"rgb(255, 255, 255)"},{"shot":"dark-mate"}]'
# A missing file is an expected refusal. Its inline explanation must stay readable.
yv drive agents --allow-errors --steps '[{"click":"css:.agent-card[aria-label=\"TEST-Sunny\"] .agent-message"},{"click":{"role":"button","name":"TEST missing file","exact":true}},{"expect":"css:.mate-bubble .file-link-error[role=alert]","text":"TEST-mate-gone.csv was not found"},{"eval":"getComputedStyle(document.querySelector(\".mate-bubble .file-link-error\")).color","equals":"rgb(255, 255, 255)"},{"shot":"file-error"}]'
```

### every-mate-colour-is-readable

The neutral bubble (now the owner’s) keeps at least 10:1 contrast. The
accent bubble (now the reply) still uses the face’s shade and has at least
5:1 contrast for text, links and inline code with every preset.

```sh
check=$(cat <<'JS'
(() => {
  const bubble = document.querySelector(".mate-bubble");
  const style = getComputedStyle(bubble);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const pixel = colour => {
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = colour;
    ctx.fillRect(0, 0, 1, 1);
    return [...ctx.getImageData(0, 0, 1, 1).data];
  };
  const luminance = pixel => pixel.slice(0, 3).reduce((total, value, i) => {
    const v = value / 255;
    return total + [0.2126, 0.7152, 0.0722][i] * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  }, 0);
  const ratio = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  const background = pixel(style.backgroundColor);
  const code = getComputedStyle(bubble.querySelector(".prose code"));
  const codeBackground = pixel(code.backgroundColor);
  const composedCode = background.map((v, i) => (1 - codeBackground[3] / 255) * v + codeBackground[3] / 255 * codeBackground[i]);
  const face = document.querySelector(".agent-says .agent-avatar [id$=skin] stop:nth-child(2)");
  const base = pixel(face.getAttribute("stop-color"));
  const link = getComputedStyle(bubble.querySelector(".prose a"));
  const ratios = [ratio(luminance(background), luminance(pixel(style.color))),
    ratio(luminance(background), luminance(pixel(link.color))),
    ratio(luminance(composedCode), luminance(pixel(code.color)))];
  const sent = getComputedStyle(document.querySelector(".mate-thread .bubble"));
  const sentBackground = pixel(sent.backgroundColor);
  const sentInk = pixel(sent.color);
  const tint = Array.from({ length: 12 }, (_, power) => 0.9 ** power)
    .some(strength => base.slice(0, 3).every((v, i) => Math.round(v * strength) === background[i]));
  const white = [pixel(style.color), pixel(link.color), pixel(code.color)].every(ink => ink.slice(0, 3).every(v => v === 255));
  const neutral = sentBackground.join() === "243,243,243,255" && sentInk.join() === "26,26,26,255";
  if (Math.min(...ratios) < 5 || !neutral || !tint || !white || ratio(luminance(sentInk), luminance(sentBackground)) < 10 ||
      background[3] !== 255 || sentBackground[3] !== 255 || link.textDecorationLine !== "underline") {
    throw new Error("Unreadable mate chat: reply ratios " + ratios.map(v => v.toFixed(2)).join(", ") + ", sent fill " + sentBackground.join(", "));
  }
  return ratios.map(v => Number(v.toFixed(2)));
})()
JS
)
for color in green blue amber rose violet teal orange slate; do
  name="TEST-Contrast-$color"
  yv api "$(jq -nc --arg name "$name" --arg color "$color" '{op:"agent.save",agent:{name:$name,engine:"codex",model:"fake-fast",effort:"low",color:$color}}')" --wait '{"op":"agent.saved"}' --save palette_mate=agent.id
  yv api '{"op":"agent.ask","agentId":"{{palette_mate}}","text":"TEST-contrast: Read `crew status` and https://example.com/TEST"}' --wait '{"op":"event","event":{"type":"turn_completed"}}'
  steps=$(jq -nc --arg name "$name" --arg check "$check" --arg color "$color" '[{click:("css:.agent-card[aria-label=\"" + $name + "\"] .agent-message")},{expect:"css:.mate-bubble",text:"Echo: TEST-contrast",inViewport:true},{shot:$color},{eval:$check}]')
  yv drive agents --steps "$steps"
done
```

Slack DMs and channel threads open from **Slack places** on the agent’s page.
Each row has its own session and last activity. A pending Slack access request
marks the place as needing approval. The Slack map exercises the list and its
approval card at both viewports in `allow-from-an-agents-app` and follows the
Slack-origin badge in `answer-in-the-slack-thread`.

### matching-custom-colours

Viewports: both
The sidebar shows the Grok Bot swatch and the reply bubble uses a
darker shade of it. A custom colour picked from the conversation is used as-is
and survives reload. Text, inline code and links meet 4.5:1 contrast.

```sh
yv api '{"op":"agent.save","agent":{"name":"TEST-Colour chat","engine":"codex","model":"fake-fast","effort":"low","color":"violet"}}' --wait '{"op":"agent.saved"}' --save colour_chat=agent.id
yv api '{"op":"agent.ask","agentId":"{{colour_chat}}","text":"TEST-check `main` and [the docs](https://example.com)"}' --wait '{"op":"event","event":{"type":"turn_completed"}}'
OPEN='{"click":"css:.agent-card[aria-label=\"TEST-Colour chat\"] .agent-message"}'
CHECK=$(cat <<'JS'
(() => {
  const bubble = document.querySelector(".mate-bubble");
  const background = getComputedStyle(bubble).backgroundColor;
  const base = document.querySelector(".agent-says .agent-avatar [id$=skin] stop:nth-child(2)").getAttribute("stop-color");
  const rgb = c => c.startsWith("#") ? c.slice(1).match(/../g).map(x => parseInt(x, 16)) : c.match(/\d+/g).slice(0, 3).map(Number);
  const sent = getComputedStyle(document.querySelector(".mate-thread .bubble"));
  const expected = base === "#9159fe" ? [117, 72, 206] : rgb(base);
  const luminance = c => rgb(c).reduce((l, n, i) => l + (n / 255 <= 0.04045 ? n / 3294.6 : ((n / 255 + 0.055) / 1.055) ** 2.4) * [0.2126, 0.7152, 0.0722][i], 0);
  const bg = luminance(background);
  return expected.join() === rgb(background).join() && rgb(sent.backgroundColor).join() === "243,243,243" && rgb(sent.color).join() === "26,26,26" &&
    (luminance(sent.backgroundColor) + 0.05) / (luminance(sent.color) + 0.05) >= 10 && ["p", "a", "code"].every(selector => {
    const text = bubble.querySelector(selector);
    if (!text) return false;
    const ink = luminance(getComputedStyle(text).color);
    return (Math.max(ink, bg) + 0.05) / (Math.min(ink, bg) + 0.05) >= 4.5;
  });
})()
JS
)
MATCH=$(jq -nc --arg check "$CHECK" '{eval:$check,equals:true}')
for vp in desktop mobile; do
yv api '{"op":"agent.save","agent":{"id":"{{colour_chat}}","color":"violet"}}' --wait '{"op":"agent.saved"}'
DRAWER='[]'
if [ "$vp" = mobile ]; then DRAWER='[{"click":"role:button:Open sessions"}]'; fi
STEPS=$(jq -nc --argjson drawer "$DRAWER" '$drawer + [
  {expect:{css:".agent-row",hasText:"TEST-Colour chat"}},
  {shot:"sidebar"},
  {eval:"[...document.querySelectorAll(\".agent-row\")].find(row => row.textContent.includes(\"TEST-Colour chat\")).querySelector(\"[id$=skin] stop:nth-child(2)\").getAttribute(\"stop-color\")",equals:"#9159fe"}]')
yv drive agents --viewport "$vp" --out ".verify/mate-swatches-$vp" --steps "$STEPS"
yv drive agents --viewport "$vp" --out ".verify/mate-colour-$vp" --steps "[$OPEN,{\"expect\":\"css:.mate-bubble\"},{\"shot\":\"preset\"},$MATCH,{\"eval\":\"getComputedStyle(document.querySelector('.mate-bubble')).backgroundColor === 'rgb(117, 72, 206)'\",\"equals\":true},{\"click\":\"role:button:Face and colour of TEST-Colour chat\"},{\"fill\":\"label:Custom colour\",\"value\":\"#513e70\"},{\"click\":\"role:button:Apply custom colour\"},{\"expect\":\"css:.mate-bubble\"},$MATCH,{\"shot\":\"custom-picker\"},{\"press\":\"Escape\"},{\"reload\":true},{\"expect\":\"css:.mate-bubble\"},{\"eval\":\"getComputedStyle(document.querySelector('.mate-bubble')).backgroundColor\",\"equals\":\"rgb(81, 62, 112)\"},$MATCH,{\"shot\":\"custom\"}]"
done
```

### edit-a-mates-custom-colour

Viewports: both
The mate edit form can pick a custom colour and can still switch back to a
named preset. The same choice is available in its conversation.

```sh
yv api '{"op":"agent.save","agent":{"name":"TEST-Colour form","engine":"codex","model":"fake-fast","effort":"low","color":"violet"}}' --wait '{"op":"agent.saved"}'
for vp in desktop mobile; do
  STEPS='[{"click":"role:button:Edit: TEST-Colour form"},{"fill":"label:Custom colour","value":"#526955"},{"click":"role:button:Save mate"},{"click":"role:button:Face and colour of TEST-Colour form"},{"expect":"label:Custom colour","value":"#526955"},{"click":"role:button:Colour: teal"},{"expect":"label:Custom colour","value":"#00bca6"},{"shot":"edit-colour"}]'
  yv drive agents --viewport "$vp" --steps "$STEPS"
done
```

### mate-chat-keeps-coding-details-in-activity

Viewports: both
A mate chat uses grey for sent messages and the mate’s accent for replies. Replies and approval
cards stay in the conversation, and tool details open on demand.

```sh
yv api '{"op":"agent.save","agent":{"name":"TEST-Focused chat","engine":"codex","model":"fake-fast","effort":"low","color":"violet"}}' --wait '{"op":"agent.saved"}' --save focused=agent.id
yv api '{"op":"agent.ask","agentId":"{{focused}}","text":"[edit] TEST-update the rollout"}' --wait '{"op":"event","event":{"type":"turn_completed"}}'
yv drive agents --out .verify/mate-focus --steps '[
  {"click":"css:.agent-card[aria-label=\"TEST-Focused chat\"] .agent-message"},
  {"expect": "css:.mate-bubble", "text":"Edited src/lib.rs."},
  {"shot":"conversation"},
  {"eval":"getComputedStyle(document.querySelector(\".mate-thread .bubble\")).color","equals":"rgb(26, 26, 26)"},
  {"eval":"getComputedStyle(document.querySelector(\".mate-thread .bubble\")).backgroundColor","equals":"rgb(243, 243, 243)"},
  {"expect":"css:.tool-row","count":0},
  {"expect":"css:.diff","count":0},
  {"click":"role:button:Activity"},
  {"expect":"css:.diff"},
  {"shot":"activity"}]'
yv api '{"op":"agent.ask","agentId":"{{focused}}","text":"[chart] TEST-show the rollout chart"}' --wait '{"op":"event","event":{"type":"turn_completed"}}'
yv api '{"op":"agent.ask","agentId":"{{focused}}","text":"[cmd] TEST-approve the rollout"}' --wait '{"op":"event","event":{"type":"approval_request"}}'
# The fake chart probes the sandbox. Expect exactly its two CSP messages.
yv drive agents --allow-errors --out .verify/mate-focus-cards --steps '[
  {"click":"css:.agent-card[aria-label=\"TEST-Focused chat\"] .agent-message"},
  {"expect":"css:.widget-frame"},
  {"expect":"role:button:Allow once"},
  {"expect":"css:.tool-row","count":0},
  {"shot":"cards"},
  {"click":{"css":".mate-activity button","hasText":"Activity","nth":1}},
  {"expect":"css:.tool-row"},
  {"expect":"css:.widget-frame"}]'
jq -e '(.runs | length) == 2 and all(.runs[];
  (.consoleErrors | length) == 2 and
  (.consoleErrors | all(contains("https://example.com/") and contains("Content Security Policy"))) and
  (.pageErrors + .failedApi + .httpFailures | length) == 0)' .verify/mate-focus-cards/drive.json
```

## Gotchas

- Real engines are not exercised here: the scripted Codex echoes what the user
  typed (it strips the preamble) and calls tools for `[[tool …]]` markers.
  Whether a real model sets itself up well from the first-run rules, or
  follows an agent's instructions, is not proven by this map.
- An agent's own Slack app past the token step needs Slack: slack.md drives it
  against the fake, and `tests/slack.rs` covers the install's redirect.
- A fresh engine context (a full context, a lost thread, a new model) is
  covered by `tests/agents.rs`, not here: its only sign in the UI is a note
  line in the thread.
- An agent's move between hosts (the record handed over, its old
  conversation left as an ordinary session, the next one seeded with the
  latest exchanges), the hand-over of records an older hub kept (and an older
  host keeping its copy), the preamble, changed notes and a fresh context on
  a remote are covered by `tests/agents.rs` against two or three daemons;
  here the form's note about a move and a move from the box are driven.
- A kept record's tools when its host is older (they act on the hub), and a
  host copy from a hub that does not answer tools (no tools offered), are
  covered by `tests/agent_tools.rs`, not here.
