# Design with Claude

A session on another engine (Codex, OpenCode, Grok, Gemini) can offer the
owner a Claude design sub-session with Crew's `design_with_claude` tool: a card
in its thread, "This is design work", with the brief the agent drafted, the
files it names, the Claude account to use (the one last used for design in
the repo, else the one with the most usage left; accounts that cannot design
are not offered) and two buttons. **Design with Claude** starts it; **Keep it
in Codex** closes the card and tells the agent to do the design itself.
**Edit** opens the brief. Nothing starts until the owner picks.

**New design with Claude** (the Claude mark next to Attach files in a
session's reply box, not in a mate's chat or a design session) opens the same
brief, empty: account, goal, screens, sizes (Desktop 1440 × 900, iPhone
390 × 844), directions (1 to 4) and files to read first.

A design session is a Claude session with `kind: "design"` under the session
that asked (`parent`): in its folder and branch, nested under it in the
sidebar ("Designs for …", with its frames so far, "2/4"). The asking session
keeps working. Its thread shows the design live: "You started a Claude design
sub-session", then a card with the account, Open in Claude Design, how many
frames are drawn, a small sandboxed preview of each, Review so far and Message
Claude. The fake Claude sidecar designs on every turn: a link
(`https://claude.ai/artifact/TESTdesign1`), one frame per direction and size
in the brief, a publish, then "Designed: <link>". `[design-slow]` in the brief
waits 1.5 s after each frame.

Each round the design session captures is its `design` artifact, one
revision per round: a card in its thread, and on a wide screen the session
opens on it. The view has the rounds (R1, R2…), Desktop / iPhone / Both, a
column per direction with each frame sandboxed, and Open in Claude Design.
Clicking a frame pins a numbered comment there; each comment is an artifact
edit, so it reaches the designer with the next turn, and it carries over to
later rounds. The board moves: a drag or a trackpad's wheel pans it, a pinch or
⌘-scroll zooms where the pointer is, and its pill's −, percent and + zoom
around the middle (0 resets, the arrows nudge). **Ask for a revision** sends the
request with the round's
unsent pins (where each sits, in % across and down) as a normal message and
marks them sent.

**Pick B** (on each direction's column) hands the design back: the design
session is asked for a short spec next to its frames (`spec-B.md`: Tokens,
Components, States, What to build; the fake writes one). When that turn
ends, the picked round's frames are copied to `.crew/design/<id>/picked/`,
and the session that asked gets a "Design handed back" card (picked B · R1,
the frames small, the spec's four sections, what went into its agent's
context, Open design) and a turn with the link, frame paths, spec and the
owner's comments on B. The design's sidebar row says "done · picked B".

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

### offer-card

The agent's offer is a card with its brief, its files, an account and both
choices, at both viewports. Nothing has started.

```sh
yv api '{"op":"session.create","engine":"codex","model":"fake-fast","effort":"low","cwd":"{{repo}}","worktree":true,"permission":"ask","text":"TEST-redesign billing [[tool design_with_claude {\"brief\":\"TEST-billing page: plans easy to compare, invoices with filters.\",\"screens\":[\"Billing overview\",\"Invoices\"],\"sizes\":[\"desktop\",\"iphone\"],\"directions\":3,\"files\":[\"src/routes/billing/BillingPage.tsx\"]}]]"}' --wait '{"op":"created"}' --save offer_sid=sessionId
yv drive 'session:{{offer_sid}}' --viewport both --steps '[{"expect":"role:group:Design with Claude","text":"This is design work"},{"expect":"role:group:Design with Claude","text":"Brief, drafted by Codex"},{"expect":"role:group:Design with Claude","text":"2 screens · Desktop and iPhone · 3 directions"},{"expect":"role:group:Design with Claude","text":"BillingPage.tsx"},{"expect":{"role":"button","name":"Design account"},"text":"Default"},{"expect":{"role":"button","name":"Design with Claude","exact":true}},{"expect":"role:button:Keep it in Codex"},{"shot":"offer"}]'
yv state --expect '{"sessions":[{"id":"{{offer_sid}}","status":"idle"}]}'
```

### account-picker

The card's account opens every Claude account on the host: plan, login, what
is left of its 5-hour and week windows, whether it can design (one that cannot,
or is not logged in, cannot be picked), and Remember for the repo.

```sh
yv api '{"op":"account.add","engine":"claude","name":"TEST-Old client"}' --wait '{"op":"accounts"}'
yv drive 'session:{{offer_sid}}' --viewport both --steps '[{"click":{"role":"button","name":"Design account"}},{"expect":"role:dialog:Design account"},{"expect":{"role":"radio","name":"Default"}},{"eval":"document.querySelector(\".design-pop input[type=radio][value=default]\").checked","equals":true},{"expect":"role:dialog:Design account","text":"Claude Max"},{"expect":"role:dialog:Design account","text":"Design available"},{"expect":{"role":"radio","name":"TEST-Old client"},"enabled":false},{"expect":"role:dialog:Design account","text":"Not logged in"},{"expect":{"role":"checkbox","name":"Remember for"}},{"eval":"document.querySelector(\".design-pop .design-remember input\").checked","equals":true},{"shot":"picker"},{"press":"Escape"},{"expect":"role:dialog:Design account","visible":false}]'
```

### edit-brief

Edit opens the brief with the agent's draft in it; Cancel leaves the card as it was.

```sh
yv drive 'session:{{offer_sid}}' --viewport both --steps '[{"click":{"role":"button","name":"Edit","exact":true,"within":"role:group:Design with Claude"}},{"expect":"role:dialog:Brief for Claude"},{"expect":"label:Goal","value":"TEST-billing page: plans easy to compare, invoices with filters."},{"expect":"label:Screens","value":"Billing overview\nInvoices"},{"expect":"role:radio:Default"},{"shot":"brief"},{"click":"role:button:Cancel"},{"expect":"role:dialog:Brief for Claude","visible":false},{"expect":"role:group:Design with Claude","text":"This is design work"}]'
```

### start-from-card

Design with Claude starts the design under the session: the card says so, the
design session is nested under it, and its first turn designs.

```sh
yv drive 'session:{{offer_sid}}' --viewport desktop --steps '[{"click":{"role":"button","name":"Design with Claude","exact":true}},{"expect":"css:.thread","text":"You started a Claude design sub-session."},{"expect":"css:.design-live","text":"Round 1 ready"},{"expect":"css:.design-live","text":"6 of 6 frames"},{"expect":{"role":"group","name":"Designs for TEST-redesign billing"},"text":"TEST-billing page"},{"wait":2000},{"shot":"started"}]'
yv state --expect '{"sessions":[{"kind":"design","parent":"{{offer_sid}}","engine":"claude","design":{"url":"https://claude.ai/artifact/TESTdesign1","expected":6}}]}'
```

### keep-in-codex

Keep it in Codex closes the card, and the agent hears it as its next turn.

```sh
yv api '{"op":"session.create","engine":"codex","model":"fake-fast","effort":"low","cwd":"{{repo}}","worktree":true,"permission":"ask","text":"TEST-redesign settings [[tool design_with_claude {\"brief\":\"TEST-settings page\"}]]"}' --wait '{"op":"created"}' --save keep_sid=sessionId
yv drive 'session:{{keep_sid}}' --viewport mobile --steps '[{"click":"role:button:Keep it in Codex"},{"expect":"css:.thread","text":"Kept the design in Codex. The agent was told."},{"expect":"css:.thread","text":"Echo: The user chose to keep the design with you"},{"shot":"kept"}]'
```

### new-design-from-composer

New design with Claude in the reply box opens an empty brief; Start design
starts the design under the session.

```sh
yv drive 'session:{{sid_echo}}' --viewport mobile --steps '[{"click":"role:button:New design with Claude"},{"expect":"role:dialog:Brief for Claude"},{"expect":{"role":"button","name":"Start design"},"enabled":false},{"fill":"label:Goal","value":"TEST-a calmer greeting screen"},{"click":{"role":"button","name":"3","exact":true,"within":"role:dialog:Brief for Claude"}},{"shot":"composer-brief"},{"click":"role:button:Start design"},{"expect":"role:dialog:Brief for Claude","visible":false},{"expect":"css:.thread","text":"You started a Claude design sub-session."},{"wait":1500}]'
yv state --expect '{"sessions":[{"kind":"design","parent":"{{sid_echo}}","title":"TEST-a calmer greeting screen: design"}]}'
```

### live-card

While the design session draws, the asking session's card counts the frames
and shows each one as it lands (some, not all, of 4 while it is still
drafting: the fake draws one every 1.5 s, so the exact count depends on when
the check runs); when the turn ends, the round is ready.

```sh
yv drive 'session:{{sid_echo}}' --viewport desktop --steps '[{"click":"role:button:New design with Claude"},{"fill":"label:Goal","value":"TEST-a slower redesign [design-slow]"},{"click":{"role":"button","name":"2","exact":true,"within":"role:dialog:Brief for Claude"}},{"click":"role:button:Start design"},{"expect":{"role":"group","name":"Design: TEST-a slower redesign [design-slow]: design"},"text":"Drafting 2 directions…"},{"eval":"/Drafting 2 directions…[\\s\\S]*[123] of 4 frames/.test(document.querySelector(\"[aria-label=\\\"Design: TEST-a slower redesign [design-slow]: design\\\"]\").innerText)","equals":true},{"expect":{"role":"group","name":"Design: TEST-a slower redesign [design-slow]: design"},"text":"Review so far"},{"shot":"live-drafting"},{"expect":{"role":"group","name":"Design: TEST-a slower redesign [design-slow]: design"},"text":"Round 1 ready","timeout":15000},{"expect":{"role":"group","name":"Design: TEST-a slower redesign [design-slow]: design"},"text":"4 of 4 frames"},{"expect":"css:[aria-label=\"Design: TEST-a slower redesign [design-slow]: design\"] .design-thumb iframe","count":4},{"expect":{"role":"group","name":"Designs for TEST-say hello"},"text":"4 of 4 frames"},{"shot":"live-ready"}]'
yv drive 'session:{{sid_echo}}' --viewport mobile --steps '[{"expect":{"role":"group","name":"Design: TEST-a slower redesign [design-slow]: design"},"text":"Round 1 ready"},{"expect":"css:[aria-label=\"Design: TEST-a slower redesign [design-slow]: design\"] a.design-out[href=\"https://claude.ai/artifact/TESTdesign1\"]"},{"shot":"live-mobile"}]'
yv state --expect '{"sessions":[{"title":"TEST-a slower redesign [design-slow]: design","design":{"directions":2,"sizes":["desktop","iphone"],"ready":[]}}]}'
```

### out-of-usage

When the design's account runs out of usage, the card says which limit and
when it resets, how far it got, and offers to continue on the account with the
most left, or to wait. Continuing starts a new design session from the same
brief; the old card points to it. Its own isolated yardd, where every account
can design.

```sh
yv iso up --name usage --env YARD_FAKE_DESIGN_EVERY_ACCOUNT=1
yv iso seed --name usage
yv api '{"op":"account.add","engine":"claude","name":"TEST-Work"}' --iso usage --wait '{"op":"accounts"}'
yv drive 'session:{{sid_echo}}' --iso usage --viewport desktop --steps '[{"click":"role:button:New design with Claude"},{"fill":"label:Goal","value":"TEST-out of usage [design-limit]"},{"click":{"role":"radio","name":"Default"}},{"click":"role:button:Start design"},{"expect":"role:alert","text":"Default hit its 5-hour limit (resets "},{"expect":"role:alert","text":"Paused at 1 of 4 frames. A iPhone, B desktop, B iPhone were not started."},{"expect":"role:button:Continue on TEST-Work"},{"expect":"role:button:Wait for reset"},{"expect":{"css":".session-row","hasText":"TEST-out of usage"},"text":"Out of usage"},{"shot":"out-of-usage"},{"click":"role:button:Continue on TEST-Work"},{"expect":"css:.thread","text":"Continued on TEST-Work in a new design session."},{"expect":"role:alert","count":0},{"wait":2500},{"shot":"continued"}]'
yv drive 'session:{{sid_echo}}' --iso usage --viewport mobile --steps '[{"expect":"css:.thread","text":"Continued on TEST-Work in a new design session."},{"shot":"continued-mobile"}]'
yv state --iso usage --expect '{"sessions":[{"title":"TEST-out of usage [design-limit]: design","design":{"continuedIn":"~s"}},{"title":"TEST-out of usage [design-limit]: design","design":{"continues":"~s","rounds":[{"round":1}]}}]}'
yv iso down --name usage
```

### review

The design opens beside its session; a pin on a frame becomes a comment, the
filter narrows to one size, and a revision request sends the pin with it;
the next round shows as R2 and the pin stays on R1, marked sent.

```sh
yv api '{"op":"design.start","sessionId":"{{sid_echo}}","brief":"TEST-review the billing page","sizes":["desktop","iphone"],"directions":2}' --wait '{"op":"created"}' --save sid_review=sessionId
yv drive 'session:{{sid_review}}' --viewport desktop --steps '[{"expect":"css:.design-review .design-frame iframe","count":4,"timeout":15000},{"expect":{"role":"region","name":"Direction B"}},{"expect":"css:.design-review a.design-out[href=\"https://claude.ai/artifact/TESTdesign1\"]"},{"click":"role:button:Comment on B · desktop"},{"fill":"label:Comment 1 on B · desktop","value":"TEST-the total is too loud"},{"click":{"role":"button","name":"Comment","exact":true}},{"expect":{"role":"list","name":"Comments on B · desktop"},"text":"TEST-the total is too loud"},{"expect":"css:.design-frame .design-pin","count":1},{"shot":"review-pinned"},{"click":{"role":"button","name":"iPhone","exact":true}},{"expect":"css:.design-review .design-frame iframe","count":2},{"click":{"role":"button","name":"Both","exact":true}},{"fill":"label:Revision request","value":"TEST-go with B, quieter"},{"expect":"css:.design-revise","text":"1 comment on R1 go with it"},{"click":"role:button:Ask for a revision"},{"expect":"css:.thread","text":"Revision request for round 1:"},{"expect":{"role":"button","name":"R2","exact":true},"timeout":15000},{"expect":"css:.design-frame .design-pin","count":0},{"click":{"role":"button","name":"R1","exact":true}},{"expect":{"role":"list","name":"Comments on B · desktop"},"text":"sent"},{"shot":"review-round-2"}]'
yv drive 'session:{{sid_review}}' --viewport mobile --steps '[{"click":"role:button:Open TEST-review the billing page: design"},{"expect":"css:.artifact-sheet .design-frame iframe","count":4,"timeout":10000},{"expect":{"role":"button","name":"R2","exact":true}},{"shot":"review-mobile"}]'
yv api '{"op":"artifact.get","sessionId":"{{sid_review}}","id":"design"}' --wait '{"op":"artifact.data"}' --expect '{"artifact":{"summary":"R2 · 4 frames","data":{"rounds":[{"round":1},{"round":2}],"comments":[{"round":1,"frame":"B-desktop.html","text":"TEST-the total is too loud","sent":true}]}}}'
```

### board-pan-zoom

The board of frames moves: the zoom pill grows and shrinks it, ⌘-scroll or a
pinch zooms where the pointer is, a drag moves the whole board, and a shifted
pin stays on its frame.

```sh
yv api '{"op":"design.start","sessionId":"{{sid_echo}}","brief":"TEST-board pan and zoom","sizes":["desktop","iphone"],"directions":2}' --wait '{"op":"created"}' --save sid_board=sessionId
yv drive 'session:{{sid_board}}' --viewport desktop --steps '[{"expect":"css:.design-board .design-frame iframe","count":4,"timeout":15000},{"expect":"css:.design-board-zoom","text":"100%"},{"click":"role:button:Zoom in"},{"expect":"css:.design-board-zoom","text":"125%"},{"click":"role:button:Zoom in"},{"expect":"css:.design-board-zoom","text":"156%"},{"shot":"board-zoomed"},{"click":"role:button:Reset zoom"},{"expect":"css:.design-board-zoom","text":"100%"},{"click":"role:button:Comment on B · desktop"},{"type":"make it 10px, +2 or -1 = ok","target":"label:Comment 1 on B · desktop"},{"eval":"document.querySelector(\".design-comment-form textarea\").value","equals":"make it 10px, +2 or -1 = ok"},{"expect":"css:.design-board-zoom","text":"100%"},{"eval":"(()=>{const p=document.querySelector(\".design-pin-draft\");const r=p.getBoundingClientRect();return Math.round(r.width)===20&&Math.round(r.height)===20;})()","equals":true},{"shot":"board-comment"},{"click":"role:button:Cancel"},{"eval":"(()=>{const b=document.querySelector(\".design-board\");const f=document.querySelector(\".design-frame.desktop .design-frame-box\");const r=f.getBoundingClientRect();const px=r.left+50,py=r.top+50;window.__anchor={wx:50/r.width,wy:50/r.height,px,py};b.dispatchEvent(new WheelEvent(\"wheel\",{deltaY:-200,ctrlKey:true,clientX:px,clientY:py,bubbles:true,cancelable:true}));return true;})()","equals":true},{"expect":"css:.design-board-zoom","text":"200%"},{"eval":"(()=>{const f=document.querySelector(\".design-frame.desktop .design-frame-box\");const r=f.getBoundingClientRect();const a=window.__anchor;return Math.abs(r.left+a.wx*r.width-a.px)<2&&Math.abs(r.top+a.wy*r.height-a.py)<2;})()","equals":true},{"click":"role:button:Reset zoom"},{"eval":"(()=>{const b=document.querySelector(\".design-board\");const r=b.getBoundingClientRect();const p=(t,id,x,y)=>b.dispatchEvent(new PointerEvent(t,{bubbles:true,pointerId:id,isPrimary:id===11,pointerType:\"touch\",button:0,buttons:1,clientX:r.left+x,clientY:r.top+y}));p(\"pointerdown\",11,200,150);p(\"pointerdown\",12,300,150);p(\"pointermove\",11,150,150);p(\"pointermove\",12,350,150);p(\"pointerup\",11,150,150);p(\"pointerup\",12,350,150);return true;})()","equals":true},{"expect":"css:.design-board-zoom","text":"200%"},{"click":"role:button:Reset zoom"},{"eval":"(()=>{const b=document.querySelector(\".design-board\");const r=b.getBoundingClientRect();const p=(t,x,y)=>b.dispatchEvent(new PointerEvent(t,{bubbles:true,pointerId:1,isPrimary:true,button:0,buttons:1,clientX:r.left+x,clientY:r.top+y}));p(\"pointerdown\",60,60);p(\"pointermove\",160,140);p(\"pointerup\",160,140);return true;})()","equals":true},{"wait":250},{"eval":"(()=>{const m=new DOMMatrix(getComputedStyle(document.querySelector(\".design-board-canvas\")).transform);return Math.round(m.e)===100&&Math.round(m.f)===80;})()","equals":true},{"expect":"css:.design-frame .design-pin","count":0},{"shot":"board-moved"}]'

yv drive 'session:{{sid_board}}' --viewport mobile --steps '[{"click":"role:button:Open TEST-board pan and zoom: design"},{"expect":"css:.artifact-sheet .design-board .design-frame iframe","count":4,"timeout":10000},{"click":"role:button:Zoom in"},{"expect":"css:.artifact-sheet .design-board-zoom","text":"125%"},{"shot":"board-mobile"}]'
```

### handback

Picking a direction hands its frames and spec back: the review marks it, the
design's row says "done · picked B", and the asking session shows the card.

```sh
yv api '{"op":"design.start","sessionId":"{{sid_echo}}","brief":"TEST-pick a direction","sizes":["desktop","iphone"],"directions":2}' --wait '{"op":"created"}' --save sid_pick=sessionId
yv drive 'session:{{sid_pick}}' --viewport desktop --steps '[{"expect":"css:.design-review .design-frame iframe","count":4,"timeout":15000},{"click":"role:button:Pick B"},{"expect":{"role":"region","name":"Direction B"},"text":"Picked · handed back","timeout":15000},{"expect":"role:button:Pick A","enabled":true},{"expect":{"css":".session-row","hasText":"TEST-pick a direction"},"text":"done · picked B"},{"shot":"picked"}]'
yv drive 'session:{{sid_echo}}' --viewport desktop --steps '[{"expect":{"role":"region","name":"Design handed back: TEST-pick a direction: design"},"text":"picked B · R1"},{"expect":{"role":"region","name":"Design handed back: TEST-pick a direction: design"},"text":"TEST-build the PlanCard"},{"expect":{"role":"region","name":"Design handed back: TEST-pick a direction: design"},"text":"Added to Codex\u0027s context · 2 frames, 1 spec"},{"expect":"css:[aria-label=\"Design handed back: TEST-pick a direction: design\"] .design-thumb iframe","count":2},{"shot":"handback"}]'
yv drive 'session:{{sid_echo}}' --viewport mobile --steps '[{"expect":{"role":"region","name":"Design handed back: TEST-pick a direction: design"},"text":"picked B · R1"},{"shot":"handback-mobile"}]'
yv state --expect '{"sessions":[{"title":"TEST-pick a direction: design","design":{"picked":{"direction":"B","round":1,"status":"done"}}}]}'
```

### not-in-design-sessions

A design session's reply box has no New design with Claude.

```sh
yv drive 'session:TEST-a calmer greeting screen: design' --viewport desktop --steps '[{"expect":"css:.thread","text":"Designed: https://claude.ai/artifact/TESTdesign1"},{"expect":"role:button:New design with Claude","count":0}]'
```

## Gotchas

- Real-engine check: `tools/verify/yv iso up --engines real --scripted-claude` (real
  Codex, scripted Claude). A real Claude Design turn is still not verified: it
  needs the real sidecar and the Work account, and no agent runs Claude turns.
- A design with one direction and one size has a single round, so the review
  shows no round switcher (R1 appears from the second round) and Pick A is the
  only pick. That is by design; a recipe that waits for R1 on round one waits
  forever.
- On a phone the design does not open by itself (there is no workspace tab at
  390 px): its artifact card's Open button opens the sheet
  (`.artifact-sheet .design-frame`). At desktop width the session opens it.
- `session.interrupt` answers nothing of its own (only `queue.returned` when
  queued messages come back), so a script waits for the session to leave
  `running` instead of for an ack; `yv api --wait` on it times out.
- Not built yet: "Always do this for design" on the card and a mate's own
  design account; continuing out of usage does not carry review comments
  over. Review so far opens the design
  session, which opens its design on a wide screen.
- Pins are numbered per frame in the view and per round in the revision
  message; each line names its frame, so the two need not match.
- The card has no elapsed time: yardd does not keep when a turn started.
