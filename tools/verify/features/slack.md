# Slack

The Slack connector on the Connectors page, under Messaging, the owner's own
Slack search, threads and compose (read and answered as him), and
agents' own Slack apps. The card connects the owner's own Slack: an app of his with
user scopes (his direct messages and the channels he is in, as him), made from
a configuration token (one click for a workspace an agent's app already has),
approved in Slack (which comes back to `https://yard.test/slack/oauth`, the
https address yardd serves its page on, though the page is http), then one
app-level token. Its steps show as Token, Approve, Connect; connected, the
header reads "As @test-owner in TEST-workspace" and the footer shows only each
token's kind and last four characters, with Disconnect. Below it, people
trusted to request tool use are listed with Remove. (The shared Crew bot, its default agent and
its channel rows were retired.)

An agent has a Slack app of its own, so people @mention it by its name: Add
to Slack in its header walks through a configuration refresh token (`xoxe-…`,
once per workspace), the app made from a manifest, its install (Approve in
Slack, no bot token pasted) and its app-level token (one screen, Open Basic
Information), then says "<Name> is in Slack" with its connection. A message
from a person reaches its own session for that DM or channel thread. It shows
with a Slack badge (an aubergine dot and "From TEST-Owner on Slack · #general") above
the bubble, the shared origin badge of agents.md, and the answer is posted
back in its Slack thread with :eyes: swapped for :white_check_mark:.
With a public address for Slack (opt-in, `YARD_SLACK_PUBLIC_URL` or the
`slack.publicUrl` op; the dialog does not offer it) the configuration token
is the only one: the dialog numbers two steps, the install comes back to
Crew on its own, and Slack's events come over HTTP to `/slack/events`,
signed. Its app wears the agent's face as its icon (a 1024-pixel PNG drawn
from the page's avatar), and a new name or purpose reaches Slack
(`apps.manifest.update`), its handle made from the name (`test-archivist`).

The fake: `tools/verify/fakes/fake-slack` (Web API and Socket Mode on loopback),
started by Setup; `curl "$(v slack)/_fake/message"` makes Slack send a
message (`app`: `agent` for an agent's app, `you` for the owner's), `curl
"$(v slack)/_fake/state"` reads what was posted and the reactions. Users
UOWNER (TEST-Owner) and USTRANGER; channel C0GENERAL (#general); a token with
"bad" in it is refused.

## Setup

```sh
D=$(mktemp -d /tmp/yv-fake-slack-XXXXXX)
bun tools/verify/fakes/fake-slack --port-file "$D/port" > "$D/log" 2>&1 < /dev/null &
echo $! > "$D/pid"
for i in $(seq 100); do [ -s "$D/port" ] && break; sleep 0.1; done
# Exercise the opt-in legacy inbox alongside the bots. Use YARD_PERSONAL_SLACK=0 for the default bot-only interface.
yv iso up --env "YARD_PERSONAL_SLACK=${YARD_PERSONAL_SLACK:-1},YARD_SLACK_API=http://127.0.0.1:$(cat "$D/port")/api/,YARD_ALLOW_ORIGIN=https://yard.test,YARD_SLACK_WATCH_MS=1000,YARD_SLACK_READ_MS=500"
cat > "$D/drive.sh" <<'SH'
slack_drive() {
  local name="$1"
  shift
  local args=()
  while [ "$1" != "--steps" ]; do
    args+=("$1")
    shift
  done
  local steps
  steps=$(jq -nc --arg name "$name" --argjson checks "$2" '
    [{press:"Meta+k"},
     {fill:"role:combobox:Search sessions, pages and Slack",value:$name},
     {click:{css:".navigation-option:has(.navigation-detail:text-matches(\"^Slack( ·|$)\"))",hasText:$name}}] + $checks')
  yv drive new "${args[@]}" --steps "$steps"
}
SH
yv var set slack_dir "$D"
yv var set slack "http://127.0.0.1:$(cat "$D/port")"
yv api '{"op":"agent.save","agent":{"name":"TEST-Reviewer","engine":"codex","model":"fake-fast","effort":"low","color":"rose","about":"TEST-reviews pull requests"},"ref":"slack-setup"}' --wait '{"op":"agent.saved"}' --save reviewer=agent.id
```

## Cleanup

```sh
D=$(v slack_dir)
yv iso down
yv iso down --name map-slack-remote || true
kill "$(cat "$D/pid")" 2>/dev/null || true
rm -rf "$D"
```

## Recipes

### mate-thread-in-sidebar

Viewports: both
A mate’s app can see a thread without a connected personal inbox. Only
the currently open session is selected, and its origin is visible. The list
starts closed. Totals appear in the tooltip and accessible name only.
Opening it shows up to three threads, with access to the rest.

```sh
yv api '{"op":"slack.grant","token":"xoxe-1-TEST-refresh","agentId":"{{reviewer}}","origin":"http://127.0.0.1","ref":"grant"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.app.botToken","agentId":"{{reviewer}}","token":"xoxb-agent-TEST","ref":"bot"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.app.appToken","agentId":"{{reviewer}}","token":"xapp-1-agent-TEST","ref":"app"}' --wait '{"op":"slack"}'
for i in $(seq 100); do curl -sf "$(v slack)/_fake/state" | jq -e '.connections >= 1' > /dev/null && break; sleep 0.1; done
TS=$(curl -sf -XPOST "$(v slack)/_fake/message" -d '{"app":"agent","user":"UOWNER","channel":"C0GENERAL","text":"<@UAGENT> TEST-from its own app"}' | jq -r .ts)
for i in $(seq 100); do curl -sf "$(v slack)/_fake/state" | jq -e --arg ts "$TS" '.reactions[$ts] == ["white_check_mark"]' > /dev/null && break; sleep 0.2; done
for vp in desktop mobile; do
  drawer='[]'
  if [ "$vp" = mobile ]; then drawer='[{"click":"role:button:Open sessions"}]'; fi
  steps=$(jq -nc --argjson drawer "$drawer" '$drawer + [
    {expect:"css:.agent-thread",count:0},
    {eval:"document.querySelector(\".agent-thread-toggle\").textContent.trim()",equals:""},
    {click:"css:.agent-thread-toggle"},
    {expect:"css:.agent-thread[title=\"#general · thread · TEST-from its own app\"]",count:1},
    {expect:"css:.agent-thread-name",text:"TEST-from its own app"},
    {expect:"css:.agent-thread-channel",text:"#general"},
    {expect:"css:.agent-thread.active",count:0},
    {eval:"document.documentElement.scrollWidth <= document.documentElement.clientWidth",equals:true},
    {shot:"nested"},
    {click:"css:.agent-thread"},
    {expect:"css:.origin-badge.origin-slack",text:"From TEST-Owner on Slack · #general"},
    {expect:"css:.thread",text:"TEST-from its own app"},
    {shot:"opened"}] + $drawer + [{expect:"css:.agent-thread.active[aria-current=page]",count:1}]')
  yv drive new --viewport "$vp" --steps "$steps"
done

# Several alerts in one channel should not push the rest of the sidebar away.
slack=$(v slack)
for topic in Alpha Bravo Charlie Delta; do
  TS=$(curl -sf -XPOST "$slack/_fake/message" -d '{"app":"agent","user":"UOWNER","channel":"C0GENERAL","text":"<@UAGENT> TEST-'$topic'"}' | jq -er .ts)
  for i in $(seq 100); do curl -sf "$slack/_fake/state" | jq -e --arg ts "$TS" '.reactions[$ts] == ["white_check_mark"]' > /dev/null && break; sleep 0.1; done
done
for vp in desktop mobile; do
  drawer='[]'
  if [ "$vp" = mobile ]; then drawer='[{"click":"role:button:Open sessions"}]'; fi
  steps=$(jq -nc --argjson drawer "$drawer" '$drawer + [
    {expect:{role:"button",name:"5 Slack threads for TEST-Reviewer",exact:true},count:1},
    {expect:"css:.agent-thread-toggle[title=\"Show 5 Slack threads\"]",count:1},
    {eval:"document.querySelector(\".agent-thread-toggle\").textContent.trim()",equals:""},
    {expect:"css:.agent-thread",count:0},
    {click:"css:.agent-thread-toggle"},
    {expect:"css:.agent-thread-toggle[title=\"Hide 5 Slack threads\"]",count:1},
    {expect:"css:.agent-thread",count:3},
    {expect:{css:".agent-thread-name",nth:0},text:"TEST-Delta"},
    {click:"role:button:Show 2 more"},
    {expect:"css:.agent-thread",count:5},
    {eval:"Math.abs(document.querySelector(\".agent-item .row-more\").getBoundingClientRect().y - document.querySelector(\".agent-item .agent-row\").getBoundingClientRect().y) < 10",equals:true},
    {click:{css:".agent-thread",hasText:"TEST-Alpha"}},
    {expect:"css:.thread",text:"TEST-Alpha"}] + $drawer + [
    {click:"role:button:Show fewer"},
    {expect:"css:.agent-thread",count:3},
    {expect:"css:.agent-thread.active[aria-current=page]",text:"TEST-Alpha"},
    {click:"css:.agent-thread-toggle"},
    {expect:"css:.agent-thread",count:0}]')
  yv drive new --viewport "$vp" --steps "$steps"
done
```

### mate-thread-twisty-before-the-face

Viewports: both
A mate with Slack threads folds them with a file-tree twisty in a gutter
before its face, inside the row: no box behind it, at rest or under the
pointer, only a darker chevron. Every mate's face stays on one line, with or
without threads, and the row is one full-width hover with ⋯ at its end.

```sh
yv api '{"op":"slack.grant","token":"xoxe-1-TEST-refresh","agentId":"{{reviewer}}","origin":"http://127.0.0.1","ref":"grant"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.app.botToken","agentId":"{{reviewer}}","token":"xoxb-agent-TEST","ref":"bot"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.app.appToken","agentId":"{{reviewer}}","token":"xapp-1-agent-TEST","ref":"app"}' --wait '{"op":"slack"}'
yv api '{"op":"agent.save","agent":{"name":"TEST-Quiet","engine":"codex","model":"fake-fast","effort":"low","color":"green"}}' --wait '{"op":"agent.saved"}' --save quiet_mate=agent.id
for i in $(seq 100); do curl -sf "$(v slack)/_fake/state" | jq -e '.connections >= 1' > /dev/null && break; sleep 0.1; done
TS=$(curl -sf -XPOST "$(v slack)/_fake/message" -d '{"app":"agent","user":"UOWNER","channel":"C0GENERAL","text":"<@UAGENT> TEST-twisty"}' | jq -r .ts)
for i in $(seq 100); do curl -sf "$(v slack)/_fake/state" | jq -e --arg ts "$TS" '.reactions[$ts] == ["white_check_mark"]' > /dev/null && break; sleep 0.2; done
# Twisty before the face and inside the row; the row spans the item; faces share one left edge; no box behind the twisty.
GEOM='(() => { const item = document.querySelector(".agent-item.has-threads"); const box = item.getBoundingClientRect(); const row = item.querySelector(".agent-row").getBoundingClientRect(); const twisty = item.querySelector(".agent-thread-toggle"); const t = twisty.getBoundingClientRect(); const face = item.querySelector(".row-agent-face").getBoundingClientRect(); const faces = [...document.querySelectorAll(".sidebar .row-agent-face")].map((f) => Math.round(f.getBoundingClientRect().left)); return row.width >= box.width - 1 && t.left >= row.left && t.right <= face.left && t.top >= row.top && t.bottom <= row.bottom && faces.length >= 2 && new Set(faces).size === 1 && getComputedStyle(twisty).backgroundColor === "rgba(0, 0, 0, 0)"; })()'
yv drive new --viewport desktop --steps "$(jq -nc --arg geom "$GEOM" '[
  {expect:"css:.agent-item.has-threads .agent-thread-toggle"},
  {eval:$geom,equals:true},
  {eval:"(window.__rest = getComputedStyle(document.querySelector(\".agent-thread-toggle\")).color, true)",equals:true},
  {shot:"rest"},
  {hover:"css:.agent-thread-toggle"},
  {eval:$geom,equals:true},
  {eval:"getComputedStyle(document.querySelector(\".agent-thread-toggle\")).color !== window.__rest",equals:true},
  {shot:"twisty-hover"},
  {hover:{css:".agent-row",hasText:"TEST-Reviewer"}},
  {expect:"css:.agent-item.has-threads .row-more",visible:true},
  {eval:"(() => { const box = document.querySelector(\".agent-item.has-threads\").getBoundingClientRect(); const more = document.querySelector(\".agent-item.has-threads .row-more\").getBoundingClientRect(); return box.right - more.right <= 8; })()",equals:true},
  {click:"css:.agent-thread-toggle"},
  {expect:"css:.agent-thread",text:"TEST-twisty"},
  {shot:"open"}]')"
yv drive new --viewport mobile --steps "$(jq -nc --arg geom "$GEOM" '[
  {click:"role:button:Open sessions"},
  {expect:"css:.agent-item.has-threads .agent-thread-toggle"},
  {eval:$geom,equals:true},
  {click:"css:.agent-thread-toggle"},
  {expect:"css:.agent-thread",text:"TEST-twisty"},
  {shot:"open-touch"}]')"
yv api '{"op":"agent.delete","id":"{{quiet_mate}}"}'
```

### personal-threads-stay-out-of-the-app

Viewports: both
With personal Slack connected and its inbox populated, the sidebar shows
mates. Personal Threads are absent from the sidebar and command palette. An old Threads link opens a new session.

```sh
yv api '{"op":"slack.grant","token":"xoxe-1-TEST-refresh","me":true}' --wait '{"op":"slack"}'
yv api '{"op":"slack.me.userToken","token":"xoxp-you-TEST"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.me.appToken","token":"xapp-1-you-TEST"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.inbox.import","channel":"C0GENERAL","on":true}' --wait '{"op":"slack.inbox.imported"}'
for i in $(seq 100); do
  yv state --full | jq -e '([.snapshot.slackInbox[].id] | contains(["D0ANA","C0GENERAL"]))' >/dev/null && break
  sleep 0.2
done
yv state --full | jq -e '([.snapshot.slackInbox[].id] | contains(["D0ANA","C0GENERAL"]))'
STEPS='[{"expect":{"css":".agent-row","hasText":"TEST-Reviewer"}},{"shot":"sidebar"},{"expect":{"role":"button","name":"Threads","exact":true},"count":0},{"expect":"css:.slack-dms","count":0},{"expect":"css:.slack-row","count":0}]'
yv drive new --viewport desktop --steps "$STEPS" --out .verify/personal-inbox-desktop
yv drive new --viewport mobile --steps "$(jq -nc --argjson steps "$STEPS" '[{click:"role:button:Open sessions"}] + $steps')" --out .verify/personal-inbox-mobile
yv drive new --viewport desktop --steps '[{"eval":"location.hash = \"#/slack/threads\""},{"expect":"label:Message"},{"expect":"role:heading:Threads","count":0},{"press":"Meta+k"},{"expect":{"css":".navigation-option","hasText":"Mates"}},{"expect":{"css":".navigation-option","hasText":"Slack replies and mentions"},"count":0},{"shot":"navigation"}]'
```

### not-connected

Viewports: both
Not connected, the card says what it is for, numbers three steps (Token
first) and asks for the configuration refresh token, with Get config token
opening Slack's app settings. It explains who may request tool use.

```sh
yv drive connectors --viewport desktop --steps '[{"expect":"role:heading:Messaging"},{"expect":{"css":".slack-card .connector-account-state"},"text":"Not connected"},{"expect":"css:.slack-card .slack-progress li","count":3},{"expect":{"css":".slack-card .slack-progress li[aria-current=\"step\"]","hasText":"Token"}},{"expect":{"css":".slack-card"},"text":"Your direct messages and the channels you choose"},{"expect":"label:Configuration refresh token"},{"eval":"document.querySelector(\".slack-card a.login-open\").href","equals":"https://api.slack.com/apps"},{"expect":{"css":".slack-card"},"text":"Who can request tool use"},{"eval":"!document.querySelector(\".slack-card\").innerText.includes(\"Default agent\")","equals":true},{"eval":"(document.querySelector(\".connector-apps\").scrollIntoView({block:\"start\"}), true)","equals":true},{"shot":"not-connected"}]'
yv drive connectors --viewport mobile --steps '[{"expect":"label:Configuration refresh token"},{"eval":"(document.querySelector(\".connector-apps\").scrollIntoView({block:\"start\"}), document.documentElement.scrollWidth <= document.documentElement.clientWidth)","equals":true},{"shot":"not-connected"}]'
```

### an-agents-own-slack-app

Viewports: both
Add to Slack, in TEST-Reviewer's header, takes the configuration token and
makes its own app (@agent in the fake). The page is http, yet Approve in Slack
comes back to the https address yardd serves its page on
(`https://yard.test/slack/oauth`), so no bot token is pasted; the last step is
one screen with Open Basic Information (the app's own page) and the app-level
token. Then it is in Slack and connected. A mention of its bot in #general
reaches it without its name and is answered in the thread through its app.
The mate conversation also opens its Slack session list directly at both widths.

```sh
yv api '{"op":"slack.allow","user":"UOWNER"}' --wait '{"op":"slack"}'
yv drive agents --viewport desktop --steps '[{"click":"css:.agent-card[aria-label=\"TEST-Reviewer\"] .agent-message"},{"click":"role:button:Add to Slack"},{"expect":"role:dialog:Add TEST-Reviewer to Slack"},{"expect":"css:.slack-progress li","count":3},{"fill":"label:Configuration refresh token","value":"xoxe-1-TEST-refresh"},{"click":"role:button:Create Slack app"},{"expect":{"css":".slack-progress li[aria-current=\"step\"]","hasText":"Approve"}},{"expect":"role:link:Approve in Slack"},{"expect":"label:Bot token","count":0},{"eval":"new URL(document.querySelector(\".slack-modal a.btn-primary\").href).searchParams.get(\"redirect_uri\")","equals":"https://yard.test/slack/oauth"},{"shot":"approve"},{"eval":"fetch(\"/slack/oauth?code=TEST-code&state=\" + new URL(document.querySelector(\".slack-modal a.btn-primary\").href).searchParams.get(\"state\")).then((r) => r.text()).then((t) => t.includes(\"is installed in Slack\"))","equals":true},{"expect":{"css":".slack-progress li[aria-current=\"step\"]","hasText":"Connect"}},{"expect":"role:link:Open Basic Information"},{"eval":"document.querySelector(\".slack-modal a.login-open\").href","equals":"https://api.slack.com/apps/A0AGENT/general"},{"shot":"app-token"},{"fill":"label:App-level token","value":"xapp-1-agent-TEST"},{"click":{"css":".slack-token button[type=submit]","hasText":"Connect"}},{"expect":"role:dialog:TEST-Reviewer is in Slack"},{"expect":"css:.slack-connection.is-live","text":"Connected"},{"expect":"css:.slack-modal","text":"Mention @test-reviewer"},{"shot":"in-slack"},{"click":"role:button:Done"},{"expect":"css:.agent-slack-button.is-live","text":"In Slack"}]'
yv drive agents --viewport mobile --steps '[{"click":"css:.agent-card[aria-label=\"TEST-Reviewer\"] .agent-message"},{"click":"role:button:In Slack"},{"expect":"role:dialog:TEST-Reviewer is in Slack"},{"eval":"document.documentElement.scrollWidth <= document.documentElement.clientWidth","equals":true},{"shot":"in-slack"}]'
TS=$(curl -sf -XPOST "$(v slack)/_fake/message" -d '{"app":"agent","user":"UOWNER","channel":"C0GENERAL","text":"<@UAGENT> TEST-from its own app"}' | jq -r .ts)
for i in $(seq 100); do curl -sf "$(v slack)/_fake/state" | jq -e --arg ts "$TS" '.reactions[$ts] == ["white_check_mark"]' > /dev/null && break; sleep 0.2; done
curl -sf "$(v slack)/_fake/state" | jq -e --arg ts "$TS" '(.posts | map(select(.thread_ts == $ts)) | length == 1 and (.[0].text | contains("TEST-from its own app"))) and (.manifests[0].display_information.name == "TEST-Reviewer") and (.manifests[0].features.bot_user.display_name == "test-reviewer") and (.calls | any(.method == "oauth.v2.access" and .params.redirect_uri == "https://yard.test/slack/oauth"))'
yv drive agents --viewport mobile --steps '[{"expect":{"css":".agent-card[aria-label=\"TEST-Reviewer\"]","hasText":"In Slack"}},{"click":"css:.agent-card[aria-label=\"TEST-Reviewer\"] .agent-message"},{"expect":"role:heading:Slack places"},{"click":{"css":".agent-place","hasText":"#general · thread"}},{"expect":{"css":".origin-badge.origin-slack","hasText":"From TEST-Owner on Slack · #general"}}]'
for vp in desktop mobile; do
  yv drive agents --viewport "$vp" --steps '[{"click":"css:.agent-card[aria-label=\"TEST-Reviewer\"] .agent-message"},{"expect":"role:heading:Slack places"},{"expect":"css:.agent-bar button[aria-label=\"Slack sessions\"]"},{"shot":"shortcut"},{"click":"role:button:Slack sessions"},{"expect":"role:heading:Slack sessions"},{"expect":"role:heading:TEST-Reviewer"},{"expect":{"css":".agent-session-row","hasText":"#general · thread"}},{"eval":"document.documentElement.scrollWidth <= document.documentElement.clientWidth","equals":true},{"shot":"sessions"},{"click":{"css":".agent-session-row strong a","hasText":"#general · thread"}},{"expect":"css:.thread","text":"TEST-from its own app"}]'
done
```

### allow-from-an-agents-app

Viewports: desktop
A guest's Codex request waits in its DM place. The app DMs its installer with
all three decisions. A guest's own click is acknowledged and leaves the card
open. Always allow in Crew approves this request and adds the person
to this bot’s list with Plan only. Remove revokes future trust.

```sh
yv api '{"op":"slack.grant","token":"xoxe-1-TEST-refresh","agentId":"{{reviewer}}","origin":"http://127.0.0.1","ref":"grant"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.app.botToken","agentId":"{{reviewer}}","token":"xoxb-agent-TEST","ref":"bot"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.app.appToken","agentId":"{{reviewer}}","token":"xapp-1-agent-TEST","ref":"app"}' --wait '{"op":"slack"}'
for i in $(seq 100); do curl -sf "$(v slack)/_fake/state" | jq -e '.connections >= 1' > /dev/null && break; sleep 0.1; done
TS=$(curl -sf -XPOST "$(v slack)/_fake/message" -d '{"app":"agent","channel":"DSTRANGER","user":"USTRANGER","text":"TEST-read the release checklist and summarize the verification steps for this deployment"}' | jq -r .ts)
for i in $(seq 100); do curl -sf "$(v slack)/_fake/state" | jq -e '.posts | any(.channel == "D0OWNER" and .blocks[1].type == "actions")' > /dev/null && break; sleep 0.1; done
DM=$(curl -sf "$(v slack)/_fake/state" | jq -ec '.posts[] | select(.channel == "D0OWNER" and .blocks[1].type == "actions")')
echo "$DM" | jq -e '.app == "agent" and ([.blocks[1].elements[].text.text] == ["Approve once", "Always allow TEST-Stranger", "Deny"])'
CLICK=$(echo "$DM" | jq -c '{channel, ts, user:"USTRANGER", action:"slack_access_allow", value:.blocks[1].elements[0].value}')
ACK=$(curl -sf -XPOST "$(v slack)/_fake/action" -d "$CLICK" | jq -r .envelope)
for i in $(seq 100); do curl -sf "$(v slack)/_fake/state" | jq -e --arg ack "$ACK" '.acks | index($ack)' > /dev/null && break; sleep 0.1; done
for vp in desktop mobile; do
yv drive agents --viewport "$vp" --steps '[{"click":"css:.agent-card[aria-label=\"TEST-Reviewer\"] .agent-message"},{"expect":"role:heading:Slack places"},{"expect":{"css":".agent-place","hasText":"DM with TEST-Stranger"},"text":"Needs approval"},{"expect":"css:.agent-place time"},{"shot":"places"},{"click":{"css":".agent-place","hasText":"DM with TEST-Stranger"}},{"expect":"css:.approval-title","text":"Approve tool access for this Slack request?"},{"expect":"css:.approval-what","text":"TEST-read the release checklist"},{"expect":"role:button:Approve once","enabled":true},{"expect":"role:button:Always allow TEST-Stranger","enabled":true},{"expect":"role:button:Deny","enabled":true},{"eval":"document.documentElement.scrollWidth <= document.documentElement.clientWidth","equals":true},{"shot":"approval"}]'
done
yv drive agents --viewport desktop --steps '[{"click":"css:.agent-card[aria-label=\"TEST-Reviewer\"] .agent-message"},{"click":{"css":".agent-place","hasText":"DM with TEST-Stranger"}},{"click":"role:button:Always allow TEST-Stranger"},{"expect":"css:.approval","text":"Always allowed"},{"expect":"css:.thread","text":"Echo:"},{"shot":"approved"}]'
for i in $(seq 100); do curl -sf "$(v slack)/_fake/state" | jq -e --arg ts "$TS" '.reactions[$ts] == ["white_check_mark"]' > /dev/null && break; sleep 0.1; done
curl -sf "$(v slack)/_fake/state" | jq -e --arg ts "$TS" '(.ephemerals | length == 0) and (.posts | any(.channel == "D0OWNER" and .blocks == [] and (.text | startswith("Always allowed")))) and .reactions[$ts] == ["white_check_mark"]'
yv drive connectors --viewport desktop --steps '[{"click":"role:button:Manage access for TEST-Reviewer"},{"expect":"label:Permission for USTRANGER","value":"plan"},{"shot":"allowed"},{"click":"role:button:Remove TEST-Stranger"},{"click":"role:button:Confirm removing TEST-Stranger"},{"expect":"label:Permission for USTRANGER","count":0},{"fill":"label:Search Slack members","value":"strang"},{"expect":"css:.slack-matches","text":"TEST-Stranger"},{"click":"role:button:Add read-only"},{"expect":"label:Permission for USTRANGER","value":"plan"},{"click":"role:button:Remove TEST-Stranger"},{"click":"role:button:Confirm removing TEST-Stranger"},{"expect":"label:Permission for USTRANGER","count":0},{"click":"role:button:Use member ID"},{"fill":"label:Slack member ID","value":"USTRANGER"},{"click":"role:button:Add read-only"},{"expect":"label:Permission for USTRANGER","value":"plan"},{"click":"role:button:Remove TEST-Stranger"},{"click":"role:button:Confirm removing TEST-Stranger"},{"expect":"label:Permission for USTRANGER","count":0}]'
```

### answer-in-the-slack-thread

Viewports: both
A mention of TEST-Reviewer's app in #general goes to a new place session for that thread. The
answer is posted in that thread through its app and the message ends with
:white_check_mark:. The conversation shows the message with its Slack badge
(aubergine dot) right-aligned over the bubble, then the answer.

```sh
yv api '{"op":"slack.grant","token":"xoxe-1-TEST-refresh","agentId":"{{reviewer}}","origin":"http://127.0.0.1","ref":"grant"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.app.botToken","agentId":"{{reviewer}}","token":"xoxb-agent-TEST","ref":"bot"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.app.appToken","agentId":"{{reviewer}}","token":"xapp-1-agent-TEST","ref":"app"}' --wait '{"op":"slack"}'
for i in $(seq 100); do curl -sf "$(v slack)/_fake/state" | jq -e '.connections >= 1' > /dev/null && break; sleep 0.1; done
yv api '{"op":"slack.allow","user":"UOWNER","name":"TEST-Owner"}' --wait '{"op":"slack"}'
TS=$(curl -sf -XPOST "$(v slack)/_fake/message" -d '{"app":"agent","user":"UOWNER","channel":"C0GENERAL","text":"<@UAGENT> TEST-check the release notes"}' | jq -r .ts)
for i in $(seq 100); do curl -sf "$(v slack)/_fake/state" | jq -e --arg ts "$TS" '.reactions[$ts] == ["white_check_mark"]' > /dev/null && break; sleep 0.2; done
curl -sf "$(v slack)/_fake/state" | jq -e --arg ts "$TS" '(.posts | map(select(.thread_ts == $ts and .channel == "C0GENERAL" and .app == "agent")) | length == 1 and (.[0].text | contains("TEST-check the release notes"))) and .reactions[$ts] == ["white_check_mark"]'
for vp in desktop mobile; do
yv drive agents --viewport $vp --steps '[{"click":"css:.agent-card[aria-label=\"TEST-Reviewer\"] .agent-message"},{"expect":"role:heading:Slack places"},{"click":{"css":".agent-place","hasText":"#general · thread","nth":0}},{"expect":{"css":".origin-badge.origin-slack","hasText":"From TEST-Owner on Slack · #general"}},{"eval":"getComputedStyle(document.querySelector(\".origin-slack .origin-dot\")).backgroundColor","equals":"rgb(74, 21, 75)"},{"expect":{"css":".user-message .bubble","hasText":"TEST-check the release notes"}},{"expect":{"css":".thread"},"text":"Echo:"},{"eval":"(() => { const all = document.querySelectorAll(\".origin-badge\"); const b = all[all.length - 1].getBoundingClientRect(); const m = all[all.length - 1].nextElementSibling.getBoundingClientRect(); return b.bottom <= m.top && Math.abs(b.right - m.right) <= 6 && document.documentElement.scrollWidth <= document.documentElement.clientWidth; })()","equals":true},{"shot":"thread"}]'
done
```

### connect-your-slack

Viewports: both
With a configuration token already given for an agent's app, connecting the
owner's own Slack starts with one click on the workspace (Another workspace
shows the token field). Approve in Slack comes back to
`https://yard.test/slack/oauth` though the page is http; then one screen asks
for the app-level token (Open Basic Information is his app's own page, A0YOU
in the fake), and a refused one is said plainly (that refusal is the
drive's one expected API error, hence `--allow-errors`). Connected, the card reads
"As @test-owner in TEST-workspace". His app has user scopes only and no bot.

```sh
yv api '{"op":"slack.grant","token":"xoxe-1-TEST-refresh","ref":"grant"}' --wait '{"op":"slack"}'
yv drive connectors --viewport desktop --steps '[{"click":"role:button:Another workspace"},{"expect":"label:Configuration refresh token"}]'
yv drive connectors --viewport desktop --steps '[{"expect":"css:.slack-card .slack-workspaces button","count":1},{"shot":"pick-workspace"},{"click":"css:.slack-card .slack-workspaces button"},{"expect":{"css":".slack-card .slack-progress li[aria-current=\"step\"]","hasText":"Approve"}},{"expect":{"css":".slack-card .connector-account-state"},"text":"Approve in Slack"},{"eval":"new URL(document.querySelector(\".slack-card a.btn-primary\").href).searchParams.get(\"redirect_uri\")","equals":"https://yard.test/slack/oauth"},{"expect":{"css":".slack-card"},"text":"needs an admin to approve new apps"},{"shot":"approve"},{"eval":"fetch(\"/slack/oauth?code=TEST-code&state=\" + new URL(document.querySelector(\".slack-card a.btn-primary\").href).searchParams.get(\"state\")).then((r) => r.text()).then((t) => t.includes(\"Your Slack is approved\"))","equals":true},{"expect":{"css":".slack-card .slack-progress li[aria-current=\"step\"]","hasText":"Connect"}},{"eval":"document.querySelector(\".slack-card a.login-open\").href","equals":"https://api.slack.com/apps/A0YOU/general"},{"fill":"label:App-level token","value":"xapp-1-you-bad"},{"click":{"css":".slack-card .slack-token button[type=submit]","hasText":"Connect"}},{"expect":{"css":".slack-card [role=alert]"},"text":"Slack refused that token"},{"shot":"app-token"},{"fill":"label:App-level token","value":"xapp-1-you-TEST"},{"click":{"css":".slack-card .slack-token button[type=submit]","hasText":"Connect"}},{"expect":{"css":".slack-card"},"text":"As @test-owner in TEST-workspace"},{"expect":{"css":".slack-card .connector-account-state"},"text":"Connected"},{"expect":"css:.slack-card .slack-progress","count":0},{"shot":"connected"}]' --allow-errors
yv drive connectors --viewport mobile --steps '[{"expect":{"css":".slack-card"},"text":"As @test-owner in TEST-workspace"},{"eval":"(document.querySelector(\".connector-apps\").scrollIntoView({block:\"start\"}), document.documentElement.scrollWidth <= document.documentElement.clientWidth)","equals":true},{"shot":"connected"}]'
curl -sf "$(v slack)/_fake/state" | jq -e '(.manifests | map(select(.oauth_config.scopes.user)) | length == 1 and (.[0].features.bot_user == null) and (.[0].settings.socket_mode_enabled == true)) and (.calls | any(.method == "oauth.v2.access" and .params.client_id == "C0YOU"))'
```

### tokens-stay-in-yardd

Viewports: desktop
The page shows only each of the owner's tokens' kind and last four
characters; the tokens are in no log line, and their file is readable by its
owner alone. (Run alone, it connects his Slack by pasting his user token.)

```sh
yv api '{"op":"slack.grant","token":"xoxe-1-TEST-refresh","me":true,"ref":"grant"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.me.userToken","token":"xoxp-you-TEST","ref":"user"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.me.appToken","token":"xapp-1-you-TEST","ref":"app"}' --wait '{"op":"slack"}'
yv drive connectors --viewport desktop --steps '[{"expect":"css:.slack-card .slack-tokens","text":"xoxp-…TEST · xapp-…TEST"},{"eval":"!document.body.innerText.includes(\"you-TEST\")","equals":true}]'
! grep -q "you-TEST" "$(v data)/yardd.log"
ls -l "$(v data)/slack.json" | cut -c1-10 | grep -qx -- "-rw-------"
```

### mixed-sidebar-groups-and-new-dm

Viewports: both
A mate can be pinned and grouped with a coding session. The grouping survives reload and can be renamed. The menu opens Manage mates and offers no personal DM, even with a connected inbox. Existing clients can still open a DM through the protocol.

```sh
yv api '{"op":"slack.grant","token":"xoxe-1-TEST-refresh","me":true,"ref":"grant"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.me.userToken","token":"xoxp-you-TEST","ref":"user"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.me.appToken","token":"xapp-1-you-TEST","ref":"app"}' --wait '{"op":"slack"}'
for i in $(seq 100); do yv state --full 2>/dev/null | grep -q D0ANA && break; sleep 0.2; done
yv iso seed
yv api '{"op":"session.update","sessionId":"{{sid_edit}}","archived":true}'
STEPS='[{"expect":"css:.sidebar-top .nav-row[aria-label=Mates]","count":0},{"expect":"css:.sidebar-create button[aria-label=\"New conversation options\"]"},{"click":"role:button:Actions for TEST-Reviewer"},{"click":"role:menuitem:Pin"},{"expect":{"css":".drop-zone","hasText":"Pinned"},"text":"TEST-Reviewer"},{"shot":"pinned-agent"},{"click":"role:button:Actions for TEST-Reviewer"},{"click":"role:menuitem:Unpin"},{"click":"role:button:Actions for TEST-Reviewer"},{"click":"role:menuitem:Move to group…"},{"click":"role:menuitem:New group…"},{"fill":"label:Group name","value":"TEST-Triage"},{"press":"Enter"},{"click":"role:button:Actions for TEST-say hello"},{"click":"role:menuitem:Move to group…"},{"click":"role:menuitem:TEST-Triage"},{"expect":"css:.group-zone .session-row","count":2},{"shot":"mixed-group"},{"reload":true}]'
AFTER='[{"expect":{"css":".group-zone","hasText":"TEST-Triage"},"text":"TEST-Reviewer"},{"expect":"css:.group-zone .session-row","count":2},{"click":"role:button:Actions for group TEST-Triage"},{"click":"role:menuitem:Rename"},{"fill":"label:Group name","value":"TEST-Follow up"},{"press":"Enter"},{"expect":{"css":".group-zone","hasText":"TEST-Follow up"},"text":"TEST-Reviewer"},{"expect":"css:.group-zone .session-row","count":2},{"click":"role:button:New conversation options"},{"expect":"role:menuitem:Manage mates"},{"shot":"creation-menu"},{"expect":"role:menuitem:New Slack DM","count":0},{"click":"role:menuitem:Manage mates"},{"expect":"role:heading:Mates"},{"expect":{"css":".agent-card","hasText":"TEST-Reviewer"}},{"shot":"manage-mates"}]'
yv drive new --viewport desktop --steps "$(jq -nc --argjson steps "$STEPS" --argjson after "$AFTER" '$steps + $after')"
yv drive new --viewport mobile --steps "$(jq -nc --argjson steps "$STEPS" --argjson after "$AFTER" '[{"click":"role:button:Open sessions"}] + $steps + [{"click":"role:button:Open sessions"}] + $after')"
yv api '{"op":"slack.inbox.openDm","user":"UNEWDM","ref":"open-dm"}' --wait '{"op":"slack.inbox.dmOpened"}'
yv state --full | jq -e '.snapshot.slackInbox | any(.team == "T0TEST" and .name == "TEST-Fresh DM" and .lastTs == "")'
```

### your-direct-messages

Viewports: both
Connected, a DM can be opened through search. It shows its
messages grouped by author and day, Slack's markup as text (bold, a link, a
mention by name), reactions, and "1 reply"; the thread opens in a pane (the
whole screen on a phone). Load older brings the messages older than 60 days
from Slack, and then there is no more to load.

```sh
source "$(v slack_dir)/drive.sh"
yv api '{"op":"slack.grant","token":"xoxe-1-TEST-refresh","me":true,"ref":"grant"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.me.userToken","token":"xoxp-you-TEST","ref":"user"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.me.appToken","token":"xapp-1-you-TEST","ref":"app"}' --wait '{"op":"slack"}'
for i in $(seq 100); do yv state --full 2>/dev/null | grep -q D0ANA && break; sleep 0.2; done
slack_drive 'TEST-Ana' --viewport desktop --steps '[{"expect":"role:heading:TEST-Ana"},{"expect":{"css":".slack-text strong","hasText":"bold"}},{"expect":{"css":".slack-text a","hasText":"a link"}},{"eval":"document.querySelector(\".slack-text a\").getAttribute(\"href\")","equals":"https://example.com"},{"expect":{"css":".slack-mention","hasText":"@TEST-Ana"}},{"expect":"role:button:thumbsup, 1"},{"shot":"dm"},{"click":"role:button:Load older messages"},{"expect":{"css":".slack-messages"},"text":"TEST-old news"},{"expect":"role:button:Load older messages","count":0},{"click":"role:button:1 reply"},{"expect":{"css":".slack-thread"},"text":"TEST-sure, noon"},{"shot":"thread"}]'
slack_drive 'TEST-Ana' --viewport mobile --steps '[{"expect":{"css":".slack-messages"},"text":"TEST-lunch tomorrow?"},{"eval":"document.documentElement.scrollWidth <= document.documentElement.clientWidth","equals":true},{"shot":"dm"},{"click":"role:button:1 reply"},{"expect":{"css":".slack-thread"},"text":"TEST-sure, noon"},{"eval":"getComputedStyle(document.querySelector(\".slack-main\")).display","equals":"none"},{"shot":"thread"}]'
```

### a-named-group-dm

Viewports: both
A group DM someone named in Slack ("Engineering Plan: Cycle 6") shows that
name in search and as the conversation's heading; Slack's own name for it (`mpdm-…`) never shows.

```sh
source "$(v slack_dir)/drive.sh"
curl -sf -X POST "$(v slack)/_fake/rename" -H 'content-type: application/json' -d '{"channel":"G0TRIO","name":"TEST-Engineering Plan: Cycle 6"}'
yv api '{"op":"slack.grant","token":"xoxe-1-TEST-refresh","me":true,"ref":"grant"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.me.userToken","token":"xoxp-you-TEST","ref":"user"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.me.appToken","token":"xapp-1-you-TEST","ref":"app"}' --wait '{"op":"slack"}'
for i in $(seq 100); do yv state --full 2>/dev/null | grep -q G0TRIO && break; sleep 0.2; done
for vp in desktop mobile; do
slack_drive 'TEST-Engineering Plan: Cycle 6' --viewport $vp --steps '[{"expect":"role:heading:TEST-Engineering Plan: Cycle 6"},{"expect":{"css":".slack-messages"},"text":"TEST-hello all"},{"eval":"!document.body.innerText.includes(\"mpdm-\")","equals":true},{"eval":"document.documentElement.scrollWidth <= document.documentElement.clientWidth","equals":true},{"shot":"named-group"}]'
done
```

### reply-react-and-read

Viewports: both
From Crew, as the owner: a message posted in the DM shows at once and
reaches Slack with his user token (what he typed stays plain text); a
reaction from a message's actions; a reply in the thread. Opening the group
DM reads it: its unread count goes, here and in Slack (`conversations.mark`).

```sh
source "$(v slack_dir)/drive.sh"
yv api '{"op":"slack.grant","token":"xoxe-1-TEST-refresh","me":true,"ref":"grant"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.me.userToken","token":"xoxp-you-TEST","ref":"user"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.me.appToken","token":"xapp-1-you-TEST","ref":"app"}' --wait '{"op":"slack"}'
for i in $(seq 100); do yv state --full 2>/dev/null | grep -q D0ANA && break; sleep 0.2; done
for vp in desktop mobile; do
# Each viewport reacts on a message of its own: the same reaction again would take it off.
if [ $vp = desktop ]; then M="TEST-yes,"; else M="TEST-are you around"; fi
slack_drive 'TEST-Ana' --viewport $vp --steps '[{"fill":"label:Message TEST-Ana","value":"TEST-on my way <'$vp'>"},{"click":"role:button:Send"},{"expect":{"css":".slack-messages"},"text":"TEST-on my way <'$vp'>"},{"click":{"css":".slack-message","hasText":"'"$M"'"}},{"click":"role:button:React white_check_mark"},{"expect":"role:button:white_check_mark, 1"},{"shot":"sent"},{"click":"css:.slack-replies"},{"fill":"label:Reply in the thread","value":"TEST-thread reply '$vp'"},{"click":{"css":".slack-thread button[aria-label=Send]"}},{"expect":{"css":".slack-thread"},"text":"TEST-thread reply '$vp'"},{"shot":"thread-reply"}]'
done
curl -sf "$(v slack)/_fake/state" | jq -e '(.posts | map(select(.app == "you")) | (any(.text == "TEST-on my way &lt;desktop&gt;") and any(.thread_ts != null and (.text | startswith("TEST-thread reply"))))) and (.calls | any(.method == "reactions.add" and .token == "user"))'
slack_drive 'TEST-Stranger' --viewport desktop --steps '[{"expect":{"css":".slack-messages"},"text":"TEST-hello all"}]'
for i in $(seq 50); do curl -sf "$(v slack)/_fake/state" | jq -e '.marks | any(.channel == "G0TRIO")' > /dev/null && break; sleep 0.2; done
curl -sf "$(v slack)/_fake/state" | jq -e '.marks | any(.channel == "G0TRIO")'
```

### someone-new-writes

Viewports: desktop
A first message from someone the owner never wrote to (a DM yardd has not
seen) comes in live: the new conversation tops the Slack section with one
unread, and opens.

```sh
source "$(v slack_dir)/drive.sh"
yv api '{"op":"slack.grant","token":"xoxe-1-TEST-refresh","me":true,"ref":"grant"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.me.userToken","token":"xoxp-you-TEST","ref":"user"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.me.appToken","token":"xapp-1-you-TEST","ref":"app"}' --wait '{"op":"slack"}'
for i in $(seq 100); do yv state --full 2>/dev/null | grep -q D0ANA && break; sleep 0.2; done
curl -sf -XPOST "$(v slack)/_fake/message" -d '{"app":"you","user":"UNEW","channel":"D0NEW","text":"TEST-hi, I am new here"}' > /dev/null
slack_drive 'TEST-UNEW' --viewport desktop --steps '[{"expect":{"css":".slack-messages"},"text":"TEST-hi, I am new here"},{"expect":"role:heading:TEST-UNEW"},{"shot":"new-dm"}]'
```

### import-all-channels

Viewports: both
The Channels list scrolls in its own box with the scrollbar clear of the
switches, and Import all turns every channel that is not imported on at once,
the same op each switch uses (the status says Importing while it runs).

```sh
yv api '{"op":"slack.grant","token":"xoxe-1-TEST-refresh","me":true,"ref":"grant-all"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.me.userToken","token":"xoxp-you-TEST","ref":"user-all"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.me.appToken","token":"xapp-1-you-TEST","ref":"app-all"}' --wait '{"op":"slack"}'
for i in $(seq 100); do yv state --full 2>/dev/null | grep -q D0ANA && break; sleep 0.2; done
yv api '{"op":"slack.inbox.sync.seen"}'
yv drive connectors --viewport both --steps '[{"click":"role:button:Choose channels"},{"eval":"(() => { const list = document.querySelector(\".slack-channel-list\"); const sw = list.querySelector(\".slack-channel:last-child .switch\").getBoundingClientRect(); const box = list.getBoundingClientRect(); return sw.right <= box.right && sw.left >= box.left; })()","equals":true},{"eval":"(() => { const anyOff = [...document.querySelectorAll(\".slack-channel .switch\")].some((s) => s.getAttribute(\"aria-checked\") === \"false\"); return anyOff === !!document.querySelector(\".slack-import-all\"); })()","equals":true},{"shot":"channels"},{"click":"role:button:Done"}]'

```

### auto-import-new-channels

Viewports: both
In Choose channels, an "Import new channels" switch sits above the list,
off at first. Switched on, a channel he joins afterwards comes into the
local Slack inbox by itself with its message, while the channels he was
already in keep their switches as they were.

```sh
source "$(v slack_dir)/drive.sh"
yv api '{"op":"slack.grant","token":"xoxe-1-TEST-refresh","me":true,"ref":"grant-auto"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.me.userToken","token":"xoxp-you-TEST","ref":"user-auto"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.me.appToken","token":"xapp-1-you-TEST","ref":"app-auto"}' --wait '{"op":"slack"}'
for i in $(seq 100); do yv state --full 2>/dev/null | grep -q D0ANA && break; sleep 0.2; done
yv api '{"op":"slack.inbox.sync.seen"}'
yv drive connectors --viewport mobile --steps '[{"click":"role:button:Choose channels"},{"expect":"role:switch:Import new channels automatically"},{"eval":"document.querySelector(\".slack-auto-import .switch\").getAttribute(\"aria-checked\")","equals":"false"},{"shot":"auto-import-off"}]'
yv drive connectors --viewport desktop --steps '[{"click":"role:button:Choose channels"},{"eval":"document.querySelector(\".slack-auto-import .switch\").getAttribute(\"aria-checked\")","equals":"false"},{"shot":"auto-import-off"},{"click":"role:switch:Import new channels automatically"},{"wait":{"css":".slack-auto-import .switch[aria-checked=true]"}},{"shot":"auto-import-on"},{"click":"role:button:Done"}]'
yv drive connectors --viewport mobile --steps '[{"click":"role:button:Choose channels"},{"wait":{"css":".slack-auto-import .switch[aria-checked=true]"}},{"eval":"(() => { const sw = document.querySelector(\".slack-auto-import .switch\").getBoundingClientRect(); const box = document.querySelector(\".slack-channel-picker\").getBoundingClientRect(); return sw.right <= box.right && sw.left >= box.left; })()","equals":true},{"shot":"auto-import-on"}]'
curl -sf -XPOST "$(v slack)/_fake/channel" -d '{"id":"C0FRESH","name":"fresh"}'
curl -sf -XPOST "$(v slack)/_fake/message" -d '{"app":"you","user":"UANA","channel":"C0FRESH","text":"TEST-welcome to #fresh"}'
for i in $(seq 100); do yv state --full 2>/dev/null | jq -e '[.. | objects | select(.id? == "C0FRESH" and .imported == true)] | length > 0' > /dev/null && break; sleep 0.2; done
slack_drive '#fresh' --viewport both --steps '[{"expect":"role:heading:#fresh"},{"expect":{"css":".slack-messages"},"text":"TEST-welcome to #fresh"},{"shot":"fresh-channel"}]'
```

### import-a-channel

Viewports: both
Connected, the card says direct messages all come and channels only when
imported. Choose channels lists the ones he is in (#general, and
#secret-plans marked private), each with an Import switch; switched on,
#general's messages load and can be opened from search. Switched off, they leave the local inbox.

```sh
source "$(v slack_dir)/drive.sh"
yv api '{"op":"slack.grant","token":"xoxe-1-TEST-refresh","me":true,"ref":"grant"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.me.userToken","token":"xoxp-you-TEST","ref":"user"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.me.appToken","token":"xapp-1-you-TEST","ref":"app"}' --wait '{"op":"slack"}'
for i in $(seq 100); do yv state --full 2>/dev/null | grep -q D0ANA && break; sleep 0.2; done
yv api '{"op":"slack.inbox.import","channel":"C0GENERAL","on":false,"ref":"off"}' --wait '{"op":"slack.inbox.imported"}'
yv api '{"op":"slack.inbox.sync.seen"}'
yv drive connectors --viewport desktop --steps '[{"expect":{"css":".slack-channels"},"text":"all of them, new ones too"},{"click":"role:button:Choose channels"},{"expect":{"role":"switch","name":"Import #general"}},{"expect":{"css":".slack-channel","hasText":"#secret-plans"},"text":"private"},{"eval":"(document.querySelector(\".connector-apps\").scrollIntoView({block:\"start\"}), true)","equals":true},{"shot":"channels"},{"click":{"role":"switch","name":"Import #general"}},{"eval":"document.querySelector(\"[aria-label=\\\"Import #general\\\"]\").getAttribute(\"aria-checked\")","equals":"true"}]'
slack_drive '#general' --viewport desktop --steps '[{"expect":"role:heading:#general"},{"expect":{"css":".slack-messages"},"text":"TEST-shipping today"},{"shot":"channel"}]'
slack_drive '#general' --viewport mobile --steps '[{"expect":{"css":".slack-messages"},"text":"TEST-standup in 5"},{"eval":"document.documentElement.scrollWidth <= document.documentElement.clientWidth","equals":true},{"shot":"channel"}]'
yv drive connectors --viewport mobile --steps '[{"click":"role:button:Choose channels"},{"click":{"role":"switch","name":"Import #general"}},{"eval":"document.querySelector(\"[aria-label=\\\"Import #general\\\"]\").getAttribute(\"aria-checked\")","equals":"false"},{"eval":"(document.querySelector(\".connector-apps\").scrollIntoView({block:\"start\"}), document.documentElement.scrollWidth <= document.documentElement.clientWidth)","equals":true},{"shot":"channels"}]'
for i in $(seq 50); do yv state --full 2>/dev/null | grep -q C0GENERAL || break; sleep 0.2; done
```

### the-first-import

Viewports: both
The first Slack import shows its progress inline. Once it is done the
Connectors page reports how many conversations synced. Search
and the channel picker remain usable, and dismissing the summary hides it
in every window. The daemon reports the full import with no error.

```sh
yv api '{"op":"slack.me.remove","ref":"gone"}' --wait '{"op":"slack"}' || true
for i in $(seq 50); do yv state --full 2>/dev/null | grep -q D0ANA || break; sleep 0.2; done
yv api '{"op":"slack.grant","token":"xoxe-1-TEST-refresh","me":true,"ref":"grant"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.me.userToken","token":"xoxp-you-TEST","ref":"user"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.me.appToken","token":"xapp-1-you-TEST","ref":"app"}' --wait '{"op":"slack"}'
for i in $(seq 100); do yv state --full 2>/dev/null | grep -q D0ANA && break; sleep 0.2; done
for i in $(seq 100); do yv state --full 2>/dev/null | jq -e '.. | objects | select(has("slackSync")) | .slackSync | (.running == false and .first == true and .seen == false and .done == .total and .total >= 3 and .error == null)' > /dev/null && break; sleep 0.2; done
yv state --full | jq -e '[.. | objects | select(has("slackSync")) | .slackSync][0] | (.running == false and .first == true and .seen == false and .done == .total and .total >= 3 and .error == null)'
yv drive connectors --viewport mobile --steps '[{"expect":"css:.slack-import-summary","text":"conversations synced from the last 60 days"},{"fill":"label:Search connectors","value":"TEST-no-match"},{"expect":"text:No connectors match your search."},{"eval":"document.documentElement.scrollWidth <= document.documentElement.clientWidth","equals":true},{"shot":"imported"}]'
yv drive connectors --viewport desktop --steps '[{"expect":"css:.slack-import-summary"},{"shot":"imported"},{"click":"role:button:Choose channels"},{"expect":{"role":"switch","name":"Import #general"}},{"click":"role:button:Dismiss import summary"},{"expect":"css:.slack-import-summary","count":0},{"reload":true},{"expect":{"css":".slack-channels"},"text":"all of them, new ones too"},{"expect":"css:.slack-import-summary","count":0}]'
```

### messages-as-slack-draws-them

Viewports: both
A conversation reads like Slack: each day under one line with its date in a
pill, an author's picture (their initials when they have none; the daemon
keeps Ana's picture address), name and time, the message's own links in
Slack's blue. An app's alert with no text of its own shows its attachment
as a card: a green bar, a title that links, text with a link, a field, a
footer. The thread opens beside the conversation under a bar level with the
conversation's own, and its edge drags to resize it (kept after a reload).

```sh
source "$(v slack_dir)/drive.sh"
yv api '{"op":"slack.grant","token":"xoxe-1-TEST-refresh","me":true,"ref":"grant"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.me.userToken","token":"xoxp-you-TEST","ref":"user"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.me.appToken","token":"xapp-1-you-TEST","ref":"app"}' --wait '{"op":"slack"}'
for i in $(seq 100); do yv state --full 2>/dev/null | grep -q D0ANA && break; sleep 0.2; done
yv api '{"op":"slack.inbox.sync.seen"}'
yv api '{"op":"slack.inbox.import","channel":"C0GENERAL","on":true,"ref":"on"}' --wait '{"op":"slack.inbox.imported"}'
for i in $(seq 50); do yv state --full 2>/dev/null | grep -q C0GENERAL && break; sleep 0.2; done
yv state --full | jq -e '[.. | objects | select(.id? == "D0ANA")][0].face | endswith("/_fake/face/UANA")'
slack_drive '#general' --viewport desktop --steps '[{"expect":{"css":".slack-attachment-title a"},"text":"TEST-Recovered: load balancer"},{"eval":"document.querySelector(\".slack-attachment-title a\").getAttribute(\"href\")","equals":"https://example.com/monitors/1"},{"eval":"getComputedStyle(document.querySelector(\".slack-attachment\"), \"::before\").backgroundColor","equals":"rgb(54, 166, 79)"},{"expect":{"css":".slack-attachment .slack-text a","hasText":"the breakdown"}},{"expect":{"css":".slack-fields"},"text":"TEST-Metric value"},{"expect":{"css":".slack-attachment-footer"},"text":"TEST-Datadog"},{"expect":{"css":".slack-author","hasText":"TEST-Datadog"}},{"expect":{"css":".slack-day span","nth":0}},{"shot":"alert"}]'
slack_drive '#general' --viewport mobile --steps '[{"expect":{"css":".slack-attachment-title"},"text":"TEST-Recovered"},{"eval":"document.documentElement.scrollWidth <= document.documentElement.clientWidth","equals":true},{"shot":"alert"}]'
slack_drive 'TEST-Ana' --viewport desktop --steps '[{"expect":"css:.slack-conversation-head .slack-title"},{"click":"css:.slack-replies"},{"expect":{"css":".slack-thread"},"text":"TEST-sure, noon"},{"expect":"css:.slack-thread-head .slack-thread-title"},{"expect":"css:.slack-thread .slack-thread-root","count":1},{"eval":"(() => { const composer = document.querySelector(\".slack-thread .slack-composer\"); const text = composer.querySelector(\"textarea\"); const tools = composer.querySelector(\".slack-format\"); return Boolean(text && tools && (text.compareDocumentPosition(tools) & Node.DOCUMENT_POSITION_FOLLOWING)); })()","equals":true},{"eval":"Math.abs(document.querySelector(\".slack-thread .bar\").getBoundingClientRect().bottom - document.querySelector(\".slack-main .bar\").getBoundingClientRect().bottom) < 1","equals":true},{"expect":{"css":".slack-reply-count"},"text":"repl"},{"eval":"(document.querySelector(\".slack-thread .resizer\").focus(), true)","equals":true},{"press":"ArrowLeft"},{"press":"ArrowLeft"},{"eval":"Math.round(document.querySelector(\".slack-thread\").getBoundingClientRect().width)","equals":432},{"shot":"thread"},{"reload":true},{"click":"css:.slack-replies"},{"eval":"Math.round(document.querySelector(\".slack-thread\").getBoundingClientRect().width)","equals":432}]'
yv api '{"op":"slack.inbox.import","channel":"C0GENERAL","on":false,"ref":"off"}' --wait '{"op":"slack.inbox.imported"}'
for i in $(seq 50); do yv state --full 2>/dev/null | grep -q C0GENERAL || break; sleep 0.2; done
```

### format-link-and-mention-people

Viewports: both
The reply box has Slack's formatting below the text, beside Send: Bold wraps
the selection in Slack's marks, Link asks for an address and writes the link,
and `@` offers the workspace's people (not apps, not people who left) under
the agents. A picked person is named under the box ("Mentions
TEST-Stranger") and reaches Slack as a real mention; the link reaches it as
Slack's own markup, and what he typed besides stays plain text.

```sh
source "$(v slack_dir)/drive.sh"
yv api '{"op":"slack.grant","token":"xoxe-1-TEST-refresh","me":true,"ref":"grant"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.me.userToken","token":"xoxp-you-TEST","ref":"user"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.me.appToken","token":"xapp-1-you-TEST","ref":"app"}' --wait '{"op":"slack"}'
for i in $(seq 100); do yv state --full 2>/dev/null | grep -q D0ANA && break; sleep 0.2; done
yv api '{"op":"slack.inbox.sync.seen"}'
slack_drive 'TEST-Ana' --viewport desktop --steps '[{"expect":"role:toolbar:Formatting"},{"fill":"label:Message TEST-Ana","value":"TEST-fmt <b> @TEST-Str"},{"expect":"role:listbox:People and agents"},{"expect":{"css":".slack-mention-list [role=option]","hasText":"TEST-Stranger"}},{"eval":"!document.querySelector(\".slack-mention-list\").innerText.includes(\"UGONE\") && !document.querySelector(\".slack-mention-list\").innerText.includes(\"DATADOG\")","equals":true},{"shot":"people"},{"press":"Enter"},{"expect":{"css":".slack-main .composer-row"},"text":"Mentions TEST-Stranger"},{"click":"role:button:Bold"},{"expect":"label:Message TEST-Ana","value":"TEST-fmt <b> @TEST-Stranger *bold*"},{"click":"role:button:Link"},{"expect":"role:dialog:Add a link"},{"fill":"placeholder:What it says","value":"TEST-docs"},{"fill":"placeholder:https://","value":"example.com/docs"},{"shot":"link"},{"click":"role:button:Add link"},{"click":"role:button:Send"},{"expect":{"css":".slack-main .slack-mention","hasText":"@TEST-Stranger"}},{"expect":{"css":".slack-main .slack-text a","hasText":"TEST-docs"}},{"shot":"sent"}]'
curl -sf "$(v slack)/_fake/state" | jq -e '.posts | any(.app == "you" and (.text | (contains("TEST-fmt &lt;b&gt; <@USTRANGER> ") and contains("<https://example.com/docs|TEST-docs>"))))'
slack_drive 'TEST-Ana' --viewport mobile --steps '[{"expect":"role:toolbar:Formatting","inViewport":true},{"fill":"label:Message TEST-Ana","value":"TEST-phone"},{"click":"role:button:Italic"},{"expect":"label:Message TEST-Ana","value":"TEST-phone_italic_"},{"eval":"document.documentElement.scrollWidth <= document.documentElement.clientWidth","equals":true},{"shot":"toolbar"}]'
```

### files-images-and-videos

Viewports: both
A picture someone shares shows in the conversation, drawn from bytes yardd
fetched as him (the page holds a `blob:` picture and never the file's own
address); a click opens it larger. A video plays once asked for, and any
file has Save and its link to Slack. From the reply box he attaches a file
(the paperclip, a paste or a drop): it waits under the box, and Send shares
it in Slack as him with what he wrote as its comment, then shows in the
conversation. Slack is asked for each file with his user token only. The live
Slack Connect event carries only the picture’s ID. The inbox resolves its metadata
and retrieves the original when the thumbnail URL is unavailable.

```sh
source "$(v slack_dir)/drive.sh"
yv api '{"op":"slack.grant","token":"xoxe-1-TEST-refresh","me":true,"ref":"grant"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.me.userToken","token":"xoxp-you-TEST","ref":"user"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.me.appToken","token":"xapp-1-you-TEST","ref":"app"}' --wait '{"op":"slack"}'
for i in $(seq 100); do yv state --full 2>/dev/null | grep -q D0ANA && break; sleep 0.2; done
yv api '{"op":"slack.inbox.sync.seen"}'
curl -sf -XPOST "$(v slack)/_fake/share" -d '{"channel":"D0ANA","user":"UANA","name":"TEST-chart.png","text":"TEST-here is the chart","partial":true,"badThumb":true}' > /dev/null
curl -sf -XPOST "$(v slack)/_fake/share" -d '{"channel":"D0ANA","user":"UANA","name":"TEST-clip.mp4"}' > /dev/null
curl -sf -XPOST "$(v slack)/_fake/share" -d '{"channel":"D0ANA","user":"UANA","name":"TEST-notes.pdf"}' > /dev/null
for i in $(seq 50); do yv state --full 2>/dev/null | jq -e '.snapshot.slack.me.files == true and ([.. | objects | select(.id? == "D0ANA")][0].lastTs != "")' > /dev/null && break; sleep 0.2; done
yv state --full | jq -e '.snapshot.slack.me.files == true'
printf 'TEST-bytes of a text file\n' > "$(v slack_dir)/TEST-upload.txt"
slack_drive 'TEST-Ana' --viewport desktop --steps '[{"expect":{"css":".slack-messages"},"text":"TEST-here is the chart"},{"expect":"css:.slack-file-picture img"},{"eval":"(i => i.src.startsWith(\"blob:\") && i.naturalWidth === 8)(document.querySelector(\".slack-file-picture img\"))","equals":true},{"eval":"!document.body.innerHTML.includes(\"_fake/file\")","equals":true},{"click":"role:button:Open TEST-chart.png"},{"expect":"role:dialog:TEST-chart.png"},{"shot":"picture-open"},{"click":"role:button:Close"},{"click":"role:button:Play TEST-clip.mp4"},{"expect":"css:video.slack-file-video"},{"eval":"document.querySelector(\"video.slack-file-video\").src.startsWith(\"blob:\")","equals":true},{"expect":"role:button:Save TEST-notes.pdf"},{"expect":{"css":".slack-file","hasText":"TEST-notes.pdf"},"text":"Open in Slack"},{"shot":"files"},{"upload":"css:.slack-main input[type=file]","files":["'"$(v slack_dir)"'/TEST-upload.txt"]},{"expect":{"css":".slack-pending"},"text":"TEST-upload.txt"},{"fill":"label:Message TEST-Ana","value":"TEST-see attached <desktop>"},{"shot":"attached"},{"click":"role:button:Send"},{"expect":{"css":".slack-messages"},"text":"TEST-see attached <desktop>"},{"expect":"role:button:Save TEST-upload.txt"},{"expect":"css:.slack-pending","count":0}]'
curl -sf "$(v slack)/_fake/state" | jq -e '(.uploads | any(.channel == "D0ANA" and .comment == "TEST-see attached &lt;desktop&gt;" and .files == [{"name":"TEST-upload.txt","size":26}])) and (.fileReads | length > 0 and all(.token == "user") and any(.thumb) and any(.thumb == false))'
slack_drive 'TEST-Ana' --viewport mobile --steps '[{"expect":"css:.slack-file-picture img"},{"eval":"document.documentElement.scrollWidth <= document.documentElement.clientWidth","equals":true},{"click":"role:button:Open TEST-chart.png"},{"expect":"role:dialog:TEST-chart.png","inViewport":true},{"shot":"picture-open"},{"click":"role:button:Close"},{"upload":"css:.slack-main input[type=file]","files":["'"$(v slack_dir)"'/TEST-upload.txt"]},{"expect":{"css":".slack-pending"},"text":"TEST-upload.txt"},{"click":"role:button:Remove TEST-upload.txt"},{"expect":"css:.slack-pending","count":0},{"shot":"files"}]'
```

### inbox-profile-and-file-permissions

Viewports: both
If Slack cannot answer the first file permission check, the inbox checks again
on connection. A shared picture then opens in the app. A post carrying Slack
app metadata uses the signed-in member's profile when Slack identifies them as
the author. An integration's post retains its app attribution.

```sh
source "$(v slack_dir)/drive.sh"
yv api '{"op":"slack.grant","token":"xoxe-1-TEST-refresh","me":true,"ref":"grant"}' --wait '{"op":"slack"}'
curl -sf -XPOST "$(v slack)/_fake/fail-file-check" | jq -e .ok
yv api '{"op":"slack.me.userToken","token":"xoxp-you-TEST","ref":"user"}' --wait '{"op":"slack"}'
yv state --full | jq -e '.snapshot.slack.me.files == false'
yv api '{"op":"slack.me.appToken","token":"xapp-1-you-TEST","ref":"app"}' --wait '{"op":"slack"}'
for i in $(seq 100); do yv state --full 2>/dev/null | grep -q D0ANA && break; sleep 0.2; done
yv api '{"op":"slack.inbox.sync.seen"}'
curl -sf -XPOST "$(v slack)/_fake/message" -d '{"app":"you","channel":"D0ANA","user":"UOWNER","text":"TEST-my message with an app icon","bot_profile":{"icons":{"image_72":"'"$(v slack)"'/_fake/face/APP"}}}' > /dev/null
curl -sf -XPOST "$(v slack)/_fake/message" -d '{"app":"you","channel":"D0ANA","user":null,"bot_id":"B0INTEGRATION","subtype":"bot_message","text":"TEST-integration message","bot_profile":{"name":"TEST-Integration","icons":{"image_72":"'"$(v slack)"'/_fake/face/APP"}}}' > /dev/null
curl -sf -XPOST "$(v slack)/_fake/share" -d '{"channel":"D0ANA","user":"UANA","name":"TEST-available.png"}' > /dev/null
slack_drive 'TEST-Ana' --steps '[{"expect":{"css":".slack-message","hasText":"TEST-my message with an app icon"}},{"expect":{"css":".slack-message","hasText":"TEST-available.png"}},{"shot":"inbox"},{"expect":{"css":".slack-message:has(img[src$=\"/UOWNER\"])","hasText":"TEST-my message with an app icon"}},{"expect":{"css":".slack-message:has(.slack-app-tag)","hasText":"TEST-my message with an app icon"},"count":0},{"expect":{"css":".slack-message:has(.slack-app-tag)","hasText":"TEST-integration message"}},{"expect":"css:.slack-file-picture img"},{"click":"role:button:Open TEST-available.png"},{"expect":"role:dialog:TEST-available.png"},{"shot":"preview"}]'
```

### allow-files-for-an-older-app

Viewports: desktop
A Slack app approved before files were asked for may not read or share
them: the card says files need his approval, a shared picture is only a
line with its link to Slack, and the paperclip says where to allow them.
Allow files updates his app's manifest with the file scopes and shows the
approval link, which asks for them; once he has approved it again the card
says files are shown and shared, and the picture draws.

```sh
source "$(v slack_dir)/drive.sh"
yv api '{"op":"slack.grant","token":"xoxe-1-TEST-refresh","me":true,"ref":"grant"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.me.userToken","token":"xoxp-you-TEST","ref":"user"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.me.appToken","token":"xapp-1-you-TEST","ref":"app"}' --wait '{"op":"slack"}'
for i in $(seq 100); do yv state --full 2>/dev/null | grep -q D0ANA && break; sleep 0.2; done
yv api '{"op":"slack.inbox.sync.seen"}'
curl -sf -XPOST "$(v slack)/_fake/old-app" | jq -e .ok
yv api '{"op":"slack.me.userToken","token":"xoxp-you-TEST","ref":"old"}' --wait '{"op":"slack","ref":"old"}'
yv state --full | jq -e '.snapshot.slack.me.files == false'
curl -sf -XPOST "$(v slack)/_fake/share" -d '{"channel":"D0ANA","user":"UANA","name":"TEST-before.png","text":"TEST-a picture before files were allowed"}' > /dev/null
for i in $(seq 50); do yv state --full 2>/dev/null | jq -e '[.. | objects | select(.id? == "D0ANA")][0].preview == "TEST-a picture before files were allowed"' > /dev/null && break; sleep 0.2; done
slack_drive 'TEST-Ana' --viewport desktop --steps '[{"expect":{"css":".slack-file-plain","hasText":"TEST-before.png"},"text":"Open in Slack"},{"expect":{"css":".slack-message","hasText":"TEST-a picture before files were allowed"}},{"eval":"!document.querySelector(\".slack-message:last-child .slack-file-picture\")","equals":true},{"click":"role:button:Attach files"},{"expect":"role:alert","text":"Allow files for your Slack on the Connectors page first."},{"shot":"not-allowed"},{"click":"role:link:Manage Slack file access"},{"expect":"role:button:Allow files"}]'
yv drive connectors --viewport desktop --steps '[{"expect":{"css":".slack-files-row"},"text":"need your approval in Slack"},{"click":"role:button:Allow files"},{"expect":"role:link:Approve in Slack"},{"eval":"decodeURIComponent(document.querySelector(\".slack-files-approve a.btn-primary\").href).includes(\"files:read,files:write\")","equals":true},{"eval":"(document.querySelector(\".slack-files-row\").scrollIntoView({block:\"center\"}), true)","equals":true},{"shot":"approve-again"}]'
curl -sf "$(v slack)/_fake/state" | jq -e '.updates | any(.app_id == "A0YOU" and (.manifest.oauth_config.scopes.user | index("files:read") and index("files:write")))'
# He approves it again: Slack gives the token its new scopes.
curl -sf -XPOST "$(v slack)/_fake/approve-files" | jq -e .ok
yv api '{"op":"slack.me.userToken","token":"xoxp-you-TEST","ref":"again"}' --wait '{"op":"slack","ref":"again"}'
yv state --full | jq -e '.snapshot.slack.me | (.files == true and .filesAsked == false)'
yv drive connectors --viewport desktop --steps '[{"expect":{"css":".slack-files-row"},"text":"shown here, shared as you"},{"expect":"role:button:Allow files","count":0}]'
slack_drive 'TEST-Ana' --viewport desktop --steps '[{"expect":{"css":".slack-file","hasText":"TEST-before.png"}},{"expect":{"css":".slack-file-picture[aria-label=\"Open TEST-before.png\"] img"}},{"shot":"allowed"}]'
```

### call-an-agent-from-slack

Viewports: both
In a Slack conversation's reply box, @ offers the agents whose own app is in
that workspace; picking one writes its handle, the box says it calls it, and
the message goes to Slack with a real mention of its bot (so its app answers
there, in a place of its own, if it is in the conversation). Typed by hand in
any case (`@TEST-Reviewer`, as its name shows) it is a call too, exactly when
the box says so. Anything else he types stays plain text.

```sh
source "$(v slack_dir)/drive.sh"
yv api '{"op":"slack.grant","token":"xoxe-1-TEST-refresh","agentId":"{{reviewer}}","origin":"http://127.0.0.1","ref":"grant"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.app.botToken","agentId":"{{reviewer}}","token":"xoxb-agent-TEST","ref":"bot"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.app.appToken","agentId":"{{reviewer}}","token":"xapp-1-agent-TEST","ref":"app"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.grant","token":"xoxe-1-TEST-refresh","me":true,"ref":"grant2"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.me.userToken","token":"xoxp-you-TEST","ref":"user"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.me.appToken","token":"xapp-1-you-TEST","ref":"app2"}' --wait '{"op":"slack"}'
for i in $(seq 100); do yv state --full 2>/dev/null | grep -q G0TRIO && break; sleep 0.2; done
for vp in desktop mobile; do
slack_drive 'TEST-Stranger' --viewport $vp --steps '[{"click":"label:Message TEST-Ana, TEST-Stranger"},{"type":"@rev"},{"expect":{"role":"option","name":"TEST-Reviewer @test-reviewer"}},{"shot":"suggest"},{"click":{"role":"option","name":"TEST-Reviewer @test-reviewer"}},{"type":"check the deploy '$vp'"},{"expect":{"css":".slack-compose"},"text":"Calls TEST-Reviewer"},{"click":"role:button:Send"},{"expect":{"css":".slack-messages"},"text":"check the deploy '$vp'"},{"shot":"called"},{"fill":"label:Message TEST-Ana, TEST-Stranger","value":"@TEST-Reviewer typed '$vp'"},{"expect":{"css":".slack-compose"},"text":"Calls TEST-Reviewer"},{"click":"role:button:Send"},{"expect":{"css":".slack-messages"},"text":"typed '$vp'"}]'
done
curl -sf "$(v slack)/_fake/state" | jq -e '[.posts[] | select(.app == "you" and (.text | startswith("<@UAGENT> check the deploy")))] | length == 2'
curl -sf "$(v slack)/_fake/state" | jq -e '[.posts[] | select(.app == "you" and (.text | startswith("<@UAGENT> typed")))] | length == 2'
```

### call-an-agent-on-another-host

Viewports: both
His Slack is this yardd's; TEST-Far runs on a host (TEST-slack-box, a second
isolated yardd on the same fake Slack) with its own app there (@test-far, bot
UAGENT2), and TEST-Reviewer here (@test-reviewer, UAGENT). The reply box
offers both, and one message calls both: each handle goes to Slack as a real
mention of its own bot, and in his inbox each reads as its agent. With the
host gone from this yardd, TEST-Far is still offered and still called: the
mention goes through Slack to its app, not through this yardd. Its app's
icon is not sent to the offline host, so no window size gets a refusal.

```sh
source "$(v slack_dir)/drive.sh"
yv var set slack_remote_port "$(yv iso up --name map-slack-remote --env "YARD_SLACK_API=$(v slack)/api/,YARD_ALLOW_ORIGIN=https://yard.test" | jq -r .iso.port)"
yv api '{"op":"host.add","name":"TEST-slack-box","kind":"direct","url":"ws://127.0.0.1:{{slack_remote_port}}/ws"}' --wait '{"op":"hosts","hosts":[{"name":"TEST-slack-box","status":"connected","ownAgents":true}]}' --save slack_box='hosts[name=TEST-slack-box].id'
yv api '{"op":"agent.save","agent":{"name":"TEST-Far","engine":"codex","model":"fake-fast","effort":"low","color":"teal","about":"TEST-runs on the server","host":"{{slack_box}}"},"ref":"far"}' --wait '{"op":"agent.saved"}' --save far=agent.id
yv api '{"op":"slack.grant","token":"xoxe-1-TEST-refresh","agentId":"{{far}}","origin":"http://127.0.0.1","ref":"grant-far"}' --wait '{"op":"slack","ref":"grant-far"}'
yv api '{"op":"slack.app.botToken","agentId":"{{far}}","token":"xoxb-agent-2-TEST","ref":"bot-far"}' --wait '{"op":"slack","ref":"bot-far"}'
yv api '{"op":"slack.app.appToken","agentId":"{{far}}","token":"xapp-1-agent-TEST","ref":"app-far"}' --wait '{"op":"slack","ref":"app-far"}'
yv api '{"op":"slack.grant","token":"xoxe-1-TEST-refresh","agentId":"{{reviewer}}","origin":"http://127.0.0.1","ref":"grant"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.app.botToken","agentId":"{{reviewer}}","token":"xoxb-agent-TEST","ref":"bot"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.app.appToken","agentId":"{{reviewer}}","token":"xapp-1-agent-TEST","ref":"app"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.grant","token":"xoxe-1-TEST-refresh","me":true,"ref":"grant2"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.me.userToken","token":"xoxp-you-TEST","ref":"user"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.me.appToken","token":"xapp-1-you-TEST","ref":"app2"}' --wait '{"op":"slack"}'
for i in $(seq 100); do yv state --full 2>/dev/null | grep -q G0TRIO && break; sleep 0.2; done
for vp in desktop mobile; do
slack_drive 'TEST-Stranger' --viewport $vp --steps '[{"click":"label:Message TEST-Ana, TEST-Stranger"},{"type":"@"},{"expect":{"role":"option","name":"TEST-Reviewer @test-reviewer"}},{"expect":{"role":"option","name":"TEST-Far @test-far"}},{"shot":"suggest-both"},{"type":"test-f"},{"click":{"role":"option","name":"TEST-Far @test-far"}},{"type":"and @test-r"},{"click":{"role":"option","name":"TEST-Reviewer @test-reviewer"}},{"type":"look '$vp'"},{"expect":{"css":".slack-compose"},"text":"Calls TEST-Reviewer, TEST-Far"},{"click":"role:button:Send"},{"expect":{"css":".slack-messages"},"text":"look '$vp'"},{"expect":{"css":".slack-messages .slack-mention","hasText":"TEST-Far"}},{"shot":"called-both"}]'
done
curl -sf "$(v slack)/_fake/state" | jq -e '[.posts[] | select(.app == "you" and (.text | startswith("<@UAGENT2> and <@UAGENT> look")))] | length == 2'
yv iso down --name map-slack-remote
for i in $(seq 100); do yv state --full 2>/dev/null | jq -e '.snapshot.hosts | any(.name == "TEST-slack-box" and .status != "connected")' > /dev/null && break; sleep 0.2; done
yv state --full | jq -e '.snapshot.hosts | any(.name == "TEST-slack-box" and .status != "connected")'
for vp in desktop mobile; do
slack_drive 'TEST-Stranger' --viewport $vp --steps '[{"click":"label:Message TEST-Ana, TEST-Stranger"},{"type":"@test-f"},{"click":{"role":"option","name":"TEST-Far @test-far"}},{"type":"still there '$vp'?"},{"expect":{"css":".slack-compose"},"text":"Calls TEST-Far"},{"click":"role:button:Send"},{"expect":{"css":".slack-messages"},"text":"still there '$vp'?"},{"shot":"called-offline"}]'
done
curl -sf "$(v slack)/_fake/state" | jq -e '[.posts[] | select(.app == "you" and (.text | startswith("<@UAGENT2> still there")))] | length == 2'
# The recipes after this one know no such host.
yv api '{"op":"host.remove","hostId":"{{slack_box}}"}' --wait '{"op":"hosts"}'
```

### reply-box-thread-routes-to-the-apps-host

A channel reply from the owner's Crew inbox tags TEST-Routing, whose
app lives on another yardd with watching off. Slack delivers the reply as a
`message` with the sender's app ID and bot ID. The agent answers once as
its own app in the tagged thread, and records a Slack place for it.

```sh
yv var set routing_port "$(yv iso up --name map-slack-remote --env "YARD_SLACK_API=$(v slack)/api/,YARD_ALLOW_ORIGIN=https://yard.test" | jq -er .iso.port)"
yv api '{"op":"host.add","name":"TEST-slack-routing","kind":"direct","url":"ws://127.0.0.1:{{routing_port}}/ws"}' --wait '{"op":"hosts","hosts":[{"name":"TEST-slack-routing","status":"connected","ownAgents":true}]}' --save routing_host='hosts[name=TEST-slack-routing].id'
yv api '{"op":"agent.save","agent":{"name":"TEST-Routing","engine":"codex","model":"fake-fast","effort":"low","watchOff":true,"host":"{{routing_host}}"},"ref":"routing-agent"}' --wait '{"op":"agent.saved","ref":"routing-agent"}' --save routing_agent=agent.id
yv api '{"op":"slack.grant","token":"xoxe-1-TEST-refresh","agentId":"{{routing_agent}}","origin":"http://127.0.0.1","ref":"routing-grant"}' --wait '{"op":"slack","ref":"routing-grant"}'
yv api '{"op":"slack.app.botToken","agentId":"{{routing_agent}}","token":"xoxb-agent-2-TEST","ref":"routing-bot"}' --wait '{"op":"slack","ref":"routing-bot"}'
yv api '{"op":"slack.app.appToken","agentId":"{{routing_agent}}","token":"xapp-1-agent-TEST","ref":"routing-app"}' --wait '{"op":"slack","ref":"routing-app"}'
yv api '{"op":"slack.grant","token":"xoxe-1-TEST-refresh","me":true,"ref":"routing-me"}' --wait '{"op":"slack","ref":"routing-me"}'
yv api '{"op":"slack.me.userToken","token":"xoxp-you-TEST","ref":"routing-user"}' --wait '{"op":"slack","ref":"routing-user"}'
yv api '{"op":"slack.me.appToken","token":"xapp-1-you-TEST","ref":"routing-inbox"}' --wait '{"op":"slack","ref":"routing-inbox"}'
for i in $(seq 100); do
  yv state --full | jq -e --arg id "$(v routing_agent)" '.snapshot.slack.agentApps[$id].state == "connected" and .snapshot.slack.me.state == "connected"' > /dev/null && break
  sleep 0.2
done
yv api '{"op":"slack.inbox.import","channel":"C0GENERAL","on":true,"ref":"routing-import"}' --wait '{"op":"slack.inbox.imported","ref":"routing-import"}'
# Use the fixture's channel message as the thread root when viewed from the inbox.
for i in $(seq 100); do
  THREAD=$(yv api '{"op":"slack.inbox.messages","team":"T0TEST","channel":"C0GENERAL","ref":"routing-root"}' --wait '{"op":"slack.inbox.messages","ref":"routing-root"}' | jq -r '.. | objects | select(.text? == "TEST-shipping today") | .ts' | head -1)
  [ -n "$THREAD" ] && break
  sleep 0.2
done
test -n "$THREAD"
yv var set routing_thread "$THREAD"
yv api '{"op":"slack.inbox.send","team":"T0TEST","channel":"C0GENERAL","thread":"{{routing_thread}}","text":"@test-routing TEST-check the experiment","mentions":["{{routing_agent}}"],"ref":"routing-send"}' --wait '{"op":"slack.inbox.sent","ref":"routing-send"}' --save routing_ts=ts
POST=$(curl -sf "$(v slack)/_fake/state" | jq -ec --arg ts "$(v routing_ts)" '.posts[] | select(.ts == $ts and .text == "<@UAGENT2> TEST-check the experiment")')
curl -sf -XPOST "$(v slack)/_fake/raw" -d "$(jq -c '{app:"agent",event:(. + {type:"message",channel_type:"channel",user:"UOWNER",app_id:"A0YOU",bot_id:"B0YOU"} | del(.app))}' <<< "$POST")"
for i in $(seq 50); do
  curl -sf "$(v slack)/_fake/state" | jq -e --arg ts "$(v routing_ts)" '.reactions[$ts] == ["white_check_mark"]' > /dev/null && break
  sleep 0.2
done
curl -sf "$(v slack)/_fake/state" | jq -e --arg thread "$THREAD" '[.posts[] | select(.app == "agent" and (.text | contains("TEST-check the experiment")))] | length == 1 and (.[0].thread_ts == $thread and .[0].channel == "C0GENERAL")'
yv state --full | jq -e --arg id "$(v routing_agent)" --arg thread "$THREAD" '.snapshot.slack.places | any(.agentId == $id and .key == ("T0TEST/C0GENERAL/" + $thread))'
yv api '{"op":"host.remove","hostId":"{{routing_host}}"}' --wait '{"op":"hosts"}'
yv iso down --name map-slack-remote
```

### pick-an-agent-with-the-keys

Viewports: both
With two agents' apps in the workspace (TEST-Reviewer, @test-reviewer, bot
UAGENT; TEST-Reviewer Two, @test-reviewer-two, bot UAGENT2), the reply box's
@ list works like Slack's own picker: the first row is highlighted (the
textarea's `aria-activedescendant`, the row's `aria-selected`), Down and Up
move it round the ends, Enter writes the highlighted handle (a bare `@` is
never sent), Escape closes the list without sending and typing opens it
again; the agents come first, the workspace's people after them. A handle
typed in full is a complete mention: Enter sends it. The
thread pane's reply box does the same. The rows' text is centred in them. On
a phone the list fits the screen and a tap picks.

```sh
source "$(v slack_dir)/drive.sh"
yv api '{"op":"slack.grant","token":"xoxe-1-TEST-refresh","agentId":"{{reviewer}}","origin":"http://127.0.0.1","ref":"grant"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.app.botToken","agentId":"{{reviewer}}","token":"xoxb-agent-TEST","ref":"bot"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.app.appToken","agentId":"{{reviewer}}","token":"xapp-1-agent-TEST","ref":"app"}' --wait '{"op":"slack"}'
yv api '{"op":"agent.save","agent":{"name":"TEST-Reviewer Two","engine":"codex","model":"fake-fast","effort":"low","color":"teal","about":"TEST-reviews too"},"ref":"two"}' --wait '{"op":"agent.saved"}' --save reviewer_two=agent.id
yv api '{"op":"slack.grant","token":"xoxe-1-TEST-refresh","agentId":"{{reviewer_two}}","origin":"http://127.0.0.1","ref":"grant-two"}' --wait '{"op":"slack","ref":"grant-two"}'
yv api '{"op":"slack.app.botToken","agentId":"{{reviewer_two}}","token":"xoxb-agent-2-TEST","ref":"bot-two"}' --wait '{"op":"slack","ref":"bot-two"}'
yv api '{"op":"slack.app.appToken","agentId":"{{reviewer_two}}","token":"xapp-1-agent-TEST","ref":"app-two"}' --wait '{"op":"slack","ref":"app-two"}'
yv api '{"op":"slack.grant","token":"xoxe-1-TEST-refresh","me":true,"ref":"grant2"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.me.userToken","token":"xoxp-you-TEST","ref":"user"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.me.appToken","token":"xapp-1-you-TEST","ref":"app2"}' --wait '{"op":"slack"}'
for i in $(seq 100); do yv state --full 2>/dev/null | grep -q G0TRIO && break; sleep 0.2; done
# The highlighted row, as the textarea names it.
HL='{"eval":"document.getElementById(document.activeElement.getAttribute(\"aria-activedescendant\")).textContent"'
ONE='{"eval":"document.querySelectorAll(\"[role=option][aria-selected=true]\").length","equals":1}'
CENTRED='{"eval":"[...document.querySelectorAll(\"[role=option]\")].every((o) => { const r = o.getBoundingClientRect(), t = o.querySelector(\"strong\").getBoundingClientRect(); return Math.abs((t.top + t.bottom) / 2 - (r.top + r.bottom) / 2) <= 2; })","equals":true}'
slack_drive 'TEST-Stranger' --viewport desktop --steps '[{"click":"label:Message TEST-Ana, TEST-Stranger"},{"type":"@test-rev"},{"expect":"role:option","count":2},'"$HL"',"equals":"TEST-Reviewer@test-reviewer"},'"$ONE"','"$CENTRED"',{"press":"ArrowDown"},'"$HL"',"equals":"TEST-Reviewer Two@test-reviewer-two"},'"$ONE"',{"shot":"highlighted"},{"press":"ArrowDown"},'"$HL"',"equals":"TEST-Reviewer@test-reviewer"},{"press":"ArrowUp"},'"$HL"',"equals":"TEST-Reviewer Two@test-reviewer-two"},{"press":"Enter"},{"expect":"role:option","count":0},{"expect":"label:Message TEST-Ana, TEST-Stranger","value":"@test-reviewer-two "},{"type":"keys desktop"},{"expect":{"css":".slack-compose"},"text":"Calls TEST-Reviewer Two"},{"press":"Enter"},{"expect":{"css":".slack-messages"},"text":"keys desktop"},{"type":"@"},{"expect":{"role":"option","name":"TEST-Reviewer Two @test-reviewer-two"}},{"eval":"[...document.querySelectorAll(\"[role=option]\")].slice(0, 2).map((o) => o.textContent).join(\" | \")","equals":"TEST-Reviewer@test-reviewer | TEST-Reviewer Two@test-reviewer-two"},{"expect":{"role":"option","name":"TEST-Stranger"}},{"press":"Enter"},{"expect":"label:Message TEST-Ana, TEST-Stranger","value":"@test-reviewer "},{"fill":"label:Message TEST-Ana, TEST-Stranger","value":""},{"type":"@"},{"press":"Escape"},{"expect":"role:option","count":0},{"expect":"label:Message TEST-Ana, TEST-Stranger","value":"@"},{"type":"t"},{"expect":{"role":"option","name":"TEST-Reviewer Two @test-reviewer-two"}},{"eval":"[...document.querySelectorAll(\"[role=option]\")].slice(0, 2).map((o) => o.textContent).join(\" | \")","equals":"TEST-Reviewer@test-reviewer | TEST-Reviewer Two@test-reviewer-two"},{"expect":{"role":"option","name":"TEST-Stranger"}},{"fill":"label:Message TEST-Ana, TEST-Stranger","value":""},{"type":"ping exact desktop @test-reviewer"},{"expect":"role:option","count":2},'"$HL"',"equals":"TEST-Reviewer@test-reviewer"},{"press":"Enter"},{"expect":{"css":".slack-messages"},"text":"ping exact desktop"},{"expect":"label:Message TEST-Ana, TEST-Stranger","value":""},{"shot":"sent"},{"click":{"css":".slack-message","hasText":"keys desktop"}},{"click":"role:button:Reply in thread"},{"click":"label:Reply in the thread"},{"type":"@test-rev"},{"expect":{"css":".slack-thread [role=option]"},"count":2},{"press":"ArrowDown"},'"$HL"',"equals":"TEST-Reviewer Two@test-reviewer-two"},{"shot":"thread-highlighted"},{"press":"Escape"},{"expect":"role:option","count":0},{"expect":"css:.slack-thread"},{"type":"-"},{"press":"Backspace"},{"press":"ArrowDown"},{"press":"Enter"},{"expect":"label:Reply in the thread","value":"@test-reviewer-two "},{"type":"thread keys"},{"press":"Enter"},{"expect":{"css":".slack-thread"},"text":"thread keys"}]'
slack_drive 'TEST-Stranger' --viewport mobile --steps '[{"click":"label:Message TEST-Ana, TEST-Stranger"},{"type":"@test-rev"},{"expect":"role:option","count":2},'"$CENTRED"',{"eval":"(r => r.left >= 0 && r.right <= innerWidth && r.top >= 0)(document.querySelector(\".slack-compose .mention-list\").getBoundingClientRect())","equals":true},{"shot":"suggest"},{"tap":{"role":"option","name":"TEST-Reviewer Two @test-reviewer-two"}},{"expect":"role:option","count":0},{"type":"tap mobile"},{"click":"role:button:Send"},{"expect":{"css":".slack-messages"},"text":"tap mobile"},{"eval":"document.documentElement.scrollWidth <= document.documentElement.clientWidth","equals":true},{"shot":"sent"},{"click":{"css":".slack-message","hasText":"tap mobile"}},{"click":"role:button:Reply in thread"},{"click":"label:Reply in the thread"},{"type":"@test-rev"},{"expect":{"css":".slack-thread [role=option]"},"count":2},{"eval":"(r => r.left >= 0 && r.right <= innerWidth && r.top >= 0)(document.querySelector(\".slack-thread .mention-list\").getBoundingClientRect())","equals":true},{"shot":"thread-suggest"},{"tap":{"role":"option","name":"TEST-Reviewer Two @test-reviewer-two"}},{"type":"thread tap mobile"},{"click":{"css":".slack-thread button[aria-label=Send]"}},{"expect":{"css":".slack-thread"},"text":"thread tap mobile"}]'
S=$(curl -sf "$(v slack)/_fake/state")
echo "$S" | jq -e '[.posts[] | select(.app == "you" and .thread_ts == null and (.text | startswith("<@UAGENT2> keys desktop")))] | length == 1'
echo "$S" | jq -e '[.posts[] | select(.app == "you" and .text == "ping exact desktop <@UAGENT>")] | length == 1'
echo "$S" | jq -e '[.posts[] | select(.app == "you" and .thread_ts != null and (.text | startswith("<@UAGENT2> thread keys")))] | length == 1'
echo "$S" | jq -e '[.posts[] | select(.app == "you" and .thread_ts == null and (.text | startswith("<@UAGENT2> tap mobile")))] | length == 1'
echo "$S" | jq -e '[.posts[] | select(.app == "you" and .thread_ts != null and (.text | startswith("<@UAGENT2> thread tap mobile")))] | length == 1'
# A bare @ never went out, nor a half-typed handle.
echo "$S" | jq -e '[.posts[] | select(.app == "you" and (.text == "@" or (.text | test("@test-rev"))))] | length == 0'
# The recipes after this one know one agent's app.
yv api '{"op":"slack.app.remove","agentId":"{{reviewer_two}}","ref":"rm-two"}' --wait '{"op":"slack","ref":"rm-two"}'
```

### one-icon-per-picture

Viewports: both
An agent's app gets its face as its icon once: a window of either size works
out the same picture key, so opening the page at desktop and then at mobile
uploads one icon, not one per window size.

```sh
yv api '{"op":"agent.save","agent":{"name":"TEST-Painter","engine":"codex","model":"fake-fast","effort":"low","color":"amber","face":"glasses"},"ref":"painter"}' --wait '{"op":"agent.saved"}' --save painter=agent.id
yv api '{"op":"slack.grant","token":"xoxe-1-TEST-refresh","agentId":"{{painter}}","origin":"http://127.0.0.1","ref":"grant"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.app.botToken","agentId":"{{painter}}","token":"xoxb-agent-TEST","ref":"bot"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.app.appToken","agentId":"{{painter}}","token":"xapp-1-agent-TEST","ref":"app"}' --wait '{"op":"slack"}'
key() { yv state --full | jq -r --arg id "$(v painter)" '.snapshot.slack.agentApps[$id].iconKey // ""'; }
icons() { curl -sf "$(v slack)/_fake/state" | jq '.icons | length'; }
N=$(icons)
yv drive agents --viewport desktop --steps '[{"expect":{"css":".agent-card[aria-label=\"TEST-Painter\"]"}},{"shot":"painter"}]'
for i in $(seq 100); do [ -n "$(key)" ] && [ "$(icons)" -gt "$N" ] && break; sleep 0.2; done
sleep 1
K=$(key); N=$(icons)
test -n "$K"
yv drive agents --viewport mobile --steps '[{"expect":{"css":".agent-card[aria-label=\"TEST-Painter\"]"}},{"wait":2000},{"shot":"painter"}]'
sleep 1
test "$(key)" = "$K"
test "$(icons)" = "$N"
yv api '{"op":"slack.app.remove","agentId":"{{painter}}","ref":"rm"}' --wait '{"op":"slack"}'
```

### one-token-with-a-public-address

Viewports: both
With a public address for Slack (opt-in, set here by the `slack.publicUrl`
op; the dialog does not offer it), a new agent's app takes the configuration
token only: two steps (Token, Approve), the Approve link
comes back to `https://yard.test/slack/oauth` though the page is http,
and once approved the dialog says it is in Slack with Slack sending to
`/slack/events`, no connection token asked. A signed event over HTTP reaches
it and is answered in the thread; an unsigned one is refused. Its app gets the
agent's face as a 1024-pixel PNG icon, and renaming the agent renames its app
and handle in Slack.

```sh
yv api '{"op":"slack.allow","user":"UOWNER"}' --wait '{"op":"slack"}'
yv api '{"op":"agent.save","agent":{"name":"TEST-Scribe","engine":"codex","model":"fake-fast","effort":"low","color":"teal","face":"glasses"},"ref":"scribe"}' --wait '{"op":"agent.saved"}' --save scribe=agent.id
yv api '{"op":"slack.grant","token":"xoxe-1-TEST-refresh","ref":"grant"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.publicUrl","url":"https://slack.yard.test","ref":"pub"}' --wait '{"op":"slack","slack":{"publicUrl":"https://slack.yard.test"}}'
yv drive agents --viewport desktop --steps '[{"click":"css:.agent-card[aria-label=\"TEST-Scribe\"] .agent-message"},{"click":"role:button:Add to Slack"},{"expect":"role:dialog:Add TEST-Scribe to Slack"},{"expect":"css:.slack-progress li","count":2},{"shot":"public-address"},{"click":{"css":".slack-workspaces button","nth":0}},{"expect":{"css":".slack-progress li[aria-current=\"step\"]","hasText":"Approve"}},{"expect":"css:.slack-modal","text":"then TEST-Scribe is in Slack"},{"eval":"new URL(document.querySelector(\".slack-modal a.btn-primary\").href).searchParams.get(\"redirect_uri\")","equals":"https://yard.test/slack/oauth"},{"shot":"approve"},{"eval":"fetch(\"/slack/oauth?code=TEST-code&state=\" + new URL(document.querySelector(\".slack-modal a.btn-primary\").href).searchParams.get(\"state\")).then((r) => r.text()).then((t) => t.includes(\"It is ready\"))","equals":true},{"expect":"role:dialog:TEST-Scribe is in Slack"},{"expect":"css:.slack-connection","text":"Slack sends its messages to https://slack.yard.test/slack/events"},{"expect":"label:App-level token","count":0},{"shot":"in-slack"}]'
P=$(v port)
R=$(curl -sf -XPOST "$(v slack)/_fake/event" -d "{\"url\":\"http://127.0.0.1:$P/slack/events\",\"user\":\"UOWNER\",\"channel\":\"C0GENERAL\",\"text\":\"<@UAGENT> TEST-over http\"}")
echo "$R" | jq -e '.results | length == 2 and all(.status == 200)'
TS=$(echo "$R" | jq -r .ts)
for i in $(seq 100); do curl -sf "$(v slack)/_fake/state" | jq -e --arg ts "$TS" '.reactions[$ts] == ["white_check_mark"]' > /dev/null && break; sleep 0.2; done
curl -sf "$(v slack)/_fake/state" | jq -e --arg ts "$TS" '.posts | map(select(.thread_ts == $ts)) | length == 1 and (.[0].text | contains("TEST-over http"))'
curl -sf -XPOST "$(v slack)/_fake/event" -d "{\"url\":\"http://127.0.0.1:$P/slack/events\",\"user\":\"UOWNER\",\"text\":\"TEST-forged\",\"sign\":\"bad\"}" | jq -e '.results | all(.status == 401)'
for i in $(seq 100); do curl -sf "$(v slack)/_fake/state" | jq -e '.icons | any(.width == 1024 and .height == 1024 and .png)' > /dev/null && break; sleep 0.2; done
curl -sf "$(v slack)/_fake/state" | jq -e '.icons | any(.width == 1024 and .height == 1024 and .png and .type == "image/png")'
yv api '{"op":"agent.save","agent":{"id":"{{scribe}}","name":"TEST-Archivist"},"ref":"rename"}' --wait '{"op":"agent.saved"}'
for i in $(seq 100); do curl -sf "$(v slack)/_fake/state" | jq -e '.updates | any(.manifest.display_information.name == "TEST-Archivist")' > /dev/null && break; sleep 0.2; done
curl -sf "$(v slack)/_fake/state" | jq -e '.updates | map(select(.manifest.display_information.name == "TEST-Archivist")) | length >= 1 and (.[0].manifest.features.bot_user.display_name == "test-archivist") and (.[0].manifest.settings.socket_mode_enabled == false)'
yv drive agents --viewport mobile --steps '[{"click":"css:.agent-card[aria-label=\"TEST-Archivist\"] .agent-message"},{"click":"role:button:In Slack"},{"expect":"role:dialog:TEST-Archivist is in Slack"},{"expect":"css:.slack-modal","text":"Mention @test-archivist"},{"eval":"document.documentElement.scrollWidth <= document.documentElement.clientWidth","equals":true},{"shot":"renamed"}]'
yv api '{"op":"slack.app.remove","agentId":"{{scribe}}","ref":"rm"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.publicUrl","url":"","ref":"pub"}' --wait '{"op":"slack","slack":{"publicUrl":""}}'
```

### a-watched-channel

Viewports: both
Every channel an agent's app is added to is watched: an integration's alert
there (a `bot_message` with an attachment, no mention) reaches the agent as
one read-only notice after the batching window (1 s in this area's Setup).
The conversation shows it with the badge "Watched on Slack · #incidents · from
TEST-Datadog" and the note that the turn is read-only (Plan). Its triage is
posted back in the alert's own thread through the agent's own app, once, with
no :white_check_mark: on the notice, and never in the agent's DM: the notice
runs in its own per-thread session. The notice reads as Slack showed it — who
wrote it, when, and the words — never as the `<watched>` tags yardd wraps
around them for the agent. A person it names reads by name: the alert asks
`<@USTRANGER>` (how Slack writes a person), which yardd flattens to
`@USTRANGER` for the agent, and the card shows @TEST-Stranger, not the id; an
answer that mentions `<@USTRANGER>` shows the name too. The agent's Slack dialog says it watches the channels it is in and can
@mention anyone.

```sh
# The fake has one bot for every agent's app, so each app connected hears this alert and answers it:
# TEST-Reviewer's, left by earlier recipes, goes first, and the alert has one watcher.
yv api '{"op":"slack.app.remove","agentId":"{{reviewer}}","ref":"rm-reviewer"}' --wait '{"op":"slack","ref":"rm-reviewer"}' || true
yv api '{"op":"agent.save","agent":{"name":"TEST-Oncall","engine":"codex","model":"fake-fast","effort":"low","color":"amber","about":"TEST-triages alerts"},"ref":"oncall"}' --wait '{"op":"agent.saved"}' --save oncall=agent.id
yv api '{"op":"slack.grant","token":"xoxe-1-TEST-refresh","agentId":"{{oncall}}","origin":"http://127.0.0.1","ref":"grant"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.app.botToken","agentId":"{{oncall}}","token":"xoxb-agent-TEST","ref":"bot"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.app.appToken","agentId":"{{oncall}}","token":"xapp-1-agent-TEST","ref":"app"}' --wait '{"op":"slack"}'
yv drive agents --viewport desktop --steps '[{"click":"css:.agent-card[aria-label=\"TEST-Oncall\"] .agent-message"},{"click":"role:button:In Slack"},{"expect":"role:dialog:TEST-Oncall is in Slack"},{"expect":"css:.slack-modal","text":"Watch the channels it is in"},{"expect":"css:.slack-modal","text":"can @mention anyone"},{"shot":"in-slack"}]'
TS=$(curl -sf -XPOST "$(v slack)/_fake/message" -d '{"app":"agent","channel":"C0INCIDENT","user":null,"bot_id":"BTESTDD","subtype":"bot_message","username":"TEST-Datadog","text":"","attachments":[{"title":"[P1] TEST-High error rate on api","text":"Error rate 12%, ask <@USTRANGER> to check"}]}' | jq -r .ts)
for i in $(seq 150); do yv state --full 2>/dev/null | jq -e --arg id "{{oncall}}" '.snapshot.slack.agentApps[$id].state == "connected"' > /dev/null && break; sleep 0.1; done
sleep 2
curl -sf "$(v slack)/_fake/state" | jq -e --arg ts "$TS" '(.posts | map(select(.thread_ts == $ts and .app == "agent")) | length == 1) and (.reactions[$ts] == null) and (.posts | all((.channel != "D0OWNER") or ((.text // "") | contains("Automatic notice") | not)))'
yv drive agents --viewport desktop --steps '[{"click":"css:.agent-card[aria-label=\"TEST-Oncall\"] .agent-message"},{"click":{"css":".agent-place","hasText":"#incidents · thread · [P1] TEST-High error rate on api"}},{"expect":{"css":".origin-badge.origin-slack","hasText":"Watched on Slack · #incidents · from TEST-Datadog"}},{"expect":{"css":".watched-notice","hasText":"TEST-High error rate on api"}},{"expect":{"css":".watched-head","hasText":"TEST-Datadog"}},{"expect":{"css":".watched-text .slack-mention","hasText":"@TEST-Stranger"}},{"eval":"!document.querySelector(\".user-message-notice\").innerText.includes(\"USTRANGER\")","equals":true},{"eval":"(t => !t.includes(\"<watched\") && !t.includes(\"thread_ts=\"))(document.querySelector(\".user-message-notice\").innerText)","equals":true},{"expect":"css:.user-message .bubble","count":0},{"expect":{"css":".thread"},"text":"This turn is read-only (Plan)"},{"eval":"document.documentElement.scrollWidth <= document.documentElement.clientWidth","equals":true},{"shot":"notice"},{"fill":"placeholder:Reply to TEST-Oncall","value":"TEST-cc <@USTRANGER> on this"},{"click":"role:button:Send"},{"expect":{"css":".prose .slack-mention","hasText":"@TEST-Stranger"}},{"eval":"!([...document.querySelectorAll(\".prose\")].pop()?.innerText ?? \"\").includes(\"USTRANGER\")","equals":true},{"shot":"answer-mention"}]'
yv drive agents --viewport mobile --steps '[{"click":"css:.agent-card[aria-label=\"TEST-Oncall\"] .agent-message"},{"click":{"css":".agent-place","hasText":"#incidents · thread · [P1] TEST-High error rate on api"}},{"expect":{"css":".origin-badge.origin-slack","hasText":"Watched on Slack · #incidents"}},{"expect":{"css":".watched-notice","hasText":"TEST-High error rate on api"}},{"expect":{"css":".watched-text .slack-mention","hasText":"@TEST-Stranger"}},{"eval":"!document.querySelector(\".user-message-notice\").innerText.includes(\"USTRANGER\")","equals":true},{"eval":"!document.querySelector(\".user-message-notice\").innerText.includes(\"<watched\")","equals":true},{"expect":"css:.user-message .bubble","count":0},{"expect":{"css":".thread"},"text":"This turn is read-only (Plan)"},{"eval":"document.documentElement.scrollWidth <= document.documentElement.clientWidth","equals":true},{"shot":"notice"},{"click":"role:button:In Slack"},{"expect":"css:.slack-modal","text":"Watch the channels it is in"},{"eval":"document.documentElement.scrollWidth <= document.documentElement.clientWidth","equals":true},{"shot":"in-slack"}]'
yv api '{"op":"slack.app.remove","agentId":"{{oncall}}","ref":"rm"}' --wait '{"op":"slack"}'
```

### a-watched-message-filter

Viewports: both
Set a phrase in the agent's Slack dialog. A matching integration alert reaches
the agent as a read-only notice in its Slack place and gets one triage reply
in the alert's thread. A routine event in the same channel creates neither a
turn nor a post. Neither event gets a reaction.

```sh
yv api '{"op":"agent.save","agent":{"name":"TEST-Domain","engine":"codex","model":"fake-fast","effort":"low"},"ref":"domain"}' --wait '{"op":"agent.saved"}' --save domain=agent.id
yv api '{"op":"slack.grant","token":"xoxe-1-TEST-refresh","agentId":"{{domain}}","origin":"http://127.0.0.1"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.app.botToken","agentId":"{{domain}}","token":"xoxb-agent-TEST"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.app.appToken","agentId":"{{domain}}","token":"xapp-1-agent-TEST"}' --wait '{"op":"slack"}'
yv drive new --viewport desktop --steps '[{"click":{"css":".agent-row","hasText":"TEST-Domain"}},{"click":"role:button:In Slack"},{"fill":"label:Only watch messages containing","value":"domain setup failed"},{"click":"role:button:Save filter"},{"expect":{"css":".slack-watch-filter button:disabled"}},{"shot":"watch-filter-desktop"}]'
yv drive new --viewport mobile --steps '[{"click":"role:button:Open sessions"},{"click":{"css":".agent-row","hasText":"TEST-Domain"}},{"click":"role:button:In Slack"},{"expect":"label:Only watch messages containing","value":"domain setup failed"},{"eval":"document.documentElement.scrollWidth <= document.documentElement.clientWidth","equals":true},{"shot":"watch-filter-mobile"}]'
ROUTINE=$(curl -sf -XPOST "$(v slack)/_fake/message" -d '{"app":"agent","channel":"C0INCIDENT","user":null,"bot_id":"BPOSTHOG","subtype":"bot_message","text":"TEST-Custom Domains upsell viewed"}' | jq -r .ts)
FAILURE=$(curl -sf -XPOST "$(v slack)/_fake/message" -d '{"app":"agent","channel":"C0INCIDENT","user":null,"bot_id":"BPOSTHOG","subtype":"bot_message","text":"TEST-Link Domain Setup Failed"}' | jq -r .ts)
for i in $(seq 150); do yv state --full 2>/dev/null | jq -e --arg id "{{domain}}" '.snapshot.slack.agentApps[$id].state == "connected"' > /dev/null && break; sleep 0.1; done
for i in $(seq 100); do
  curl -sf "$(v slack)/_fake/state" | jq -e --arg failed "$FAILURE" 'any(.posts[]; .thread_ts == $failed)' >/dev/null && break
  sleep 0.1
done
curl -sf "$(v slack)/_fake/state" | jq -e --arg failed "$FAILURE" --arg routine "$ROUTINE" '(.posts | map(select(.thread_ts == $failed and .app == "agent")) | length == 1) and (all(.posts[]; .thread_ts != $routine)) and (.reactions[$failed] == null) and (.reactions[$routine] == null)'
yv drive new --viewport desktop --steps '[{"click":{"css":".agent-row","hasText":"TEST-Domain"}},{"click":{"css":".agent-place","hasText":"#incidents · thread · TEST-Link Domain Setup Failed"}},{"expect":{"css":".origin-badge.origin-slack","hasText":"Watched on Slack · #incidents"}},{"expect":{"css":".watched-notice","hasText":"TEST-Link Domain Setup Failed"}},{"eval":"!document.querySelector(\".thread\").innerText.includes(\"TEST-Custom Domains upsell viewed\")","equals":true},{"shot":"failure-in-conversation"}]'
yv drive new --viewport desktop --steps '[{"click":{"css":".agent-row","hasText":"TEST-Domain"}},{"expect":"css:.agent-place","count":1},{"eval":"!document.querySelector(\".agent-places, .agent-page\").innerText.includes(\"TEST-Custom Domains upsell viewed\")","equals":true},{"shot":"routine-ignored"}]'
yv api '{"op":"slack.app.remove","agentId":"{{domain}}"}' --wait '{"op":"slack"}'
```

### mute-a-channel-in-crew

A channel mute survives reloads and suppresses ordinary unread activity. Direct and channel-wide mentions still count. Search can open the channel to unmute it.

```sh
source "$(v slack_dir)/drive.sh"
yv api '{"op":"slack.grant","token":"xoxe-1-TEST-refresh","me":true}' --wait '{"op":"slack"}'
yv api '{"op":"slack.me.userToken","token":"xoxp-you-TEST"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.me.appToken","token":"xapp-1-you-TEST"}' --wait '{"op":"slack"}'
for i in $(seq 80); do
  yv state --full | jq -e 'any(.snapshot.slackInbox[]; .id == "D0ANA")' >/dev/null && break
  sleep 0.2
done
for vp in desktop mobile; do
  id="C0MUTE${vp:0:1}"
  name="TEST-mute-$vp"
  curl -sf -XPOST "$(v slack)/_fake/channel" -d "$(jq -nc --arg id "$id" --arg name "$name" '{id:$id,name:$name}')" >/dev/null
  yv api "$(jq -nc --arg id "$id" '{op:"slack.inbox.import",channel:$id,on:true}')" --wait '{"op":"slack.inbox.imported"}'
  say() {
    curl -sf -XPOST "$(v slack)/_fake/message" -d "$(jq -nc --arg id "$id" --arg text "$1" '{app:"you",channel:$id,user:"UANA",text:$text}')" >/dev/null
    for i in $(seq 80); do
      yv state --full | jq -e --arg id "$id" --arg text "$2" 'any(.snapshot.slackInbox[]; .id == $id and (.preview | contains($text)))' >/dev/null && return
      sleep 0.2
    done
    return 1
  }
  say 'TEST-hello' 'TEST-hello'
  slack_drive "#$name" --viewport "$vp" --steps "$(jq -nc --arg name "$name" '[{expect:("role:heading:#" + $name)},{shot:"before-mute"},{click:("role:button:Mute #" + $name + " in Crew")},{expect:"css:.slack-mute[aria-pressed=true]"},{shot:"muted-channel"},{reload:true},{expect:"css:.slack-mute[aria-pressed=true]"}]')"
  yv state --full | jq -e --arg id "$id" 'any(.snapshot.slackInbox[]; .id == $id and .muted == true)'
  say 'TEST-quiet activity' 'TEST-quiet'
  yv state --full | jq -e --arg id "$id" 'any(.snapshot.slackInbox[]; .id == $id and .unread == 0)'

  if [ "$vp" = desktop ]; then
    say '<@UOWNER> TEST-mention' 'TEST-mention'
  else
    say '<!channel> TEST-mention' 'TEST-mention'
  fi
  yv state --full | jq -e --arg id "$id" 'any(.snapshot.slackInbox[]; .id == $id and .unread == 1 and .mentions == 1)'
  slack_drive "#$name" --viewport "$vp" --steps "$(jq -nc --arg name "$name" '[{expect:"css:.slack-mute[aria-pressed=true]"},{click:("role:button:Mute #" + $name + " in Crew")},{expect:"css:.slack-mute[aria-pressed=false]"}]')"
  yv state --full | jq -e --arg id "$id" 'any(.snapshot.slackInbox[]; .id == $id and .muted == false)'
done
```

### mute-a-channel-across-devices-and-restarts

Mute an imported channel in one browser. After yardd restarts and catches
up, ordinary messages still have zero unread count and a mention still counts. A browser
mute from an older version is imported once, so an explicit unmute wins
when that same older preference is still present.

```sh
yv api '{"op":"slack.grant","token":"xoxe-1-TEST-refresh","me":true}' --wait '{"op":"slack"}'
yv api '{"op":"slack.me.userToken","token":"xoxp-you-TEST"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.me.appToken","token":"xapp-1-you-TEST"}' --wait '{"op":"slack"}'
curl -sf -XPOST "$(v slack)/_fake/channel" -d '{"id":"C0RESTARTMUTE","name":"TEST-restart-mute"}'
curl -sf -XPOST "$(v slack)/_fake/message" -d '{"app":"you","channel":"C0RESTARTMUTE","user":"UANA","text":"TEST-initial activity","silent":true}'
yv api '{"op":"slack.inbox.import","channel":"C0RESTARTMUTE","on":true}' --wait '{"op":"slack.inbox.imported"}'
yv drive new --viewport desktop --steps '[{"eval":"location.hash = \"#/slack/T0TEST/C0RESTARTMUTE\""},{"click":"role:button:Mute #TEST-restart-mute in Crew"},{"expect":"css:.slack-mute[aria-pressed=true]"}]'
curl -sf -XPOST "$(v slack)/_fake/message" -d '{"app":"you","channel":"C0RESTARTMUTE","user":"UANA","text":"TEST-quiet after restart","silent":true}'
yv iso restart
wait_for_preview() {
  for i in $(seq 80); do
    yv state --full | jq -e --arg text "$1" 'any(.snapshot.slackInbox[]; .id == "C0RESTARTMUTE" and (.preview | contains($text)))' >/dev/null && return
    sleep 0.2
  done
  return 1
}
wait_for_preview 'TEST-quiet after restart'
yv state --full | jq -e 'any(.snapshot.slackInbox[]; .id == "C0RESTARTMUTE" and .muted == true and .unread == 0)'
curl -sf -XPOST "$(v slack)/_fake/message" -d '{"app":"you","channel":"C0RESTARTMUTE","user":"UANA","text":"<@UOWNER> TEST-mention after restart"}'
wait_for_preview 'TEST-mention after restart'
yv state --full | jq -e 'any(.snapshot.slackInbox[]; .id == "C0RESTARTMUTE" and .muted == true and .unread == 1 and .mentions == 1)'
yv api '{"op":"slack.inbox.import","channel":"G0PRIV","on":true}' --wait '{"op":"slack.inbox.imported"}'
LEGACY='{"eval":"localStorage.setItem(\"yard.slack.mutedChannels\", JSON.stringify([JSON.stringify([\"T0TEST\",\"G0PRIV\"])]))"}'
yv drive new --viewport desktop --steps "$(jq -nc --argjson legacy "$LEGACY" '[$legacy,{reload:true},{eval:"location.hash = \"#/slack/T0TEST/G0PRIV\""},{expect:"css:.slack-mute[aria-pressed=true]"}]')"
for i in $(seq 80); do
  yv state --full | jq -e 'any(.snapshot.slackInbox[]; .id == "G0PRIV" and .muted == true)' >/dev/null && break
  sleep 0.2
done
yv state --full | jq -e 'any(.snapshot.slackInbox[]; .id == "G0PRIV" and .muted == true)'
yv drive new --viewport desktop --steps "$(jq -nc --argjson legacy "$LEGACY" '[$legacy,{eval:"location.hash = \"#/slack/T0TEST/G0PRIV\""},{expect:"css:.slack-mute[aria-pressed=true]"},{click:"role:button:Mute #secret-plans in Crew"},{expect:"css:.slack-mute[aria-pressed=false]"},{reload:true},{expect:"css:.slack-mute[aria-pressed=false]"}]')"
```

### read-in-slack-read-here

Viewports: desktop
A conversation he reads in Slack itself loses its unread count here: yardd
asks Slack for the read mark of each conversation that is unread here
(every 30 s; half a second in this area) and takes it when it is newer. A
new message in the group DM is unread in the inbox; once Slack says he
read it, the count goes, without the conversation being opened here.

```sh
yv api '{"op":"slack.grant","token":"xoxe-1-TEST-refresh","me":true,"ref":"grant"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.me.userToken","token":"xoxp-you-TEST","ref":"user"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.me.appToken","token":"xapp-1-you-TEST","ref":"app"}' --wait '{"op":"slack"}'
for i in $(seq 100); do yv state --full 2>/dev/null | grep -q G0TRIO && break; sleep 0.2; done
yv api '{"op":"slack.inbox.sync.seen"}'
curl -sf -XPOST "$(v slack)/_fake/message" -d '{"app":"you","user":"USTRANGER","channel":"G0TRIO","text":"TEST-read me in Slack"}' > /dev/null
for i in $(seq 50); do yv state --full 2>/dev/null | jq -e '[.. | objects | select(.id? == "G0TRIO")][0] | (.unread > 0 and .preview == "TEST-read me in Slack")' > /dev/null && break; sleep 0.2; done
yv state --full | jq -e '[.. | objects | select(.id? == "G0TRIO")][0] | (.unread > 0 and .preview == "TEST-read me in Slack")'
curl -sf -XPOST "$(v slack)/_fake/read" -d '{"channel":"G0TRIO"}' | jq -e .ok
for i in $(seq 50); do yv state --full 2>/dev/null | jq -e '[.. | objects | select(.id? == "G0TRIO")][0].unread == 0' > /dev/null && break; sleep 0.2; done
yv state --full | jq -e '[.. | objects | select(.id? == "G0TRIO")][0].unread == 0'
# Ana's conversation is the newest again, for recipes that open it by her name.
curl -sf -XPOST "$(v slack)/_fake/message" -d '{"app":"you","user":"UANA","channel":"D0ANA","text":"TEST-Ana again"}' > /dev/null
```

### your-slack-from-another-device

Viewports: both
His Slack is connected once, on one yardd, and every window that reaches
that yardd shows it. Here it is connected on a host (TEST-slack-server, a
second isolated yardd on the same fake Slack) and not on this yardd: this
yardd's own inbox is empty, yet its window lists the host's conversations
through search, opens one, sends a message as him through the host (Slack
gets it once) and stars it (the host keeps the star). The Connectors card
says where it is connected and offers no second sign-in and no Disconnect.

```sh
source "$(v slack_dir)/drive.sh"
yv api '{"op":"slack.me.remove","ref":"gone"}' --wait '{"op":"slack"}' || true
for i in $(seq 50); do yv state --full 2>/dev/null | jq -e '.snapshot.slackInbox | length == 0' > /dev/null && break; sleep 0.2; done
yv var set slack_remote_port "$(yv iso up --name map-slack-remote --env "YARD_SLACK_API=$(v slack)/api/,YARD_ALLOW_ORIGIN=https://yard.test" | jq -r .iso.port)"
yv api '{"op":"host.add","name":"TEST-slack-server","kind":"direct","url":"ws://127.0.0.1:{{slack_remote_port}}/ws"}' --wait '{"op":"hosts","hosts":[{"name":"TEST-slack-server","status":"connected"}]}' --save slack_server='hosts[name=TEST-slack-server].id'
yv api '{"op":"slack.grant","token":"xoxe-1-TEST-refresh","me":true,"ref":"grant"}' --iso map-slack-remote --wait '{"op":"slack"}'
yv api '{"op":"slack.me.userToken","token":"xoxp-you-TEST","ref":"user"}' --iso map-slack-remote --wait '{"op":"slack"}'
yv api '{"op":"slack.me.appToken","token":"xapp-1-you-TEST","ref":"app"}' --iso map-slack-remote --wait '{"op":"slack"}'
for i in $(seq 100); do yv state --iso map-slack-remote --full 2>/dev/null | grep -q G0TRIO && break; sleep 0.2; done
yv api '{"op":"slack.inbox.sync.seen"}' --iso map-slack-remote
yv state --full | jq -e '.snapshot.slackInbox | length == 0'
slack_drive 'TEST-Ana, TEST-Stranger' --viewport desktop --steps '[{"expect":"role:heading:TEST-Ana, TEST-Stranger"},{"expect":{"css":".slack-messages"},"text":"TEST-hello all"},{"fill":"label:Message TEST-Ana, TEST-Stranger","value":"TEST-from another device desktop"},{"click":"role:button:Send"},{"expect":{"css":".slack-messages"},"text":"TEST-from another device desktop"},{"click":"role:button:Add TEST-Ana, TEST-Stranger to favorites"},{"shot":"through-the-host"}]'
slack_drive 'TEST-Ana, TEST-Stranger' --viewport mobile --steps '[{"expect":{"css":".slack-messages"},"text":"TEST-from another device desktop"},{"fill":"label:Message TEST-Ana, TEST-Stranger","value":"TEST-from another device mobile"},{"click":"role:button:Send"},{"expect":{"css":".slack-messages"},"text":"TEST-from another device mobile"},{"shot":"through-the-host"}]'
curl -sf "$(v slack)/_fake/state" | jq -e '[.posts[] | select(.app == "you" and .channel == "G0TRIO" and (.text | startswith("TEST-from another device")))] | length == 2'
yv state --iso map-slack-remote --full | jq -e '[.. | objects | select(.id? == "G0TRIO")][0].favorite == true'
for vp in desktop mobile; do
yv drive connectors --viewport $vp --steps '[{"expect":{"css":".slack-card"},"text":"As @test-owner in TEST-workspace"},{"expect":{"css":".slack-card"},"text":"Connected on TEST-slack-server"},{"expect":"role:button:Disconnect your Slack","count":0},{"expect":"label:Configuration refresh token","count":0},{"eval":"(document.querySelector(\".slack-card\").scrollIntoView({block:\"start\"}), document.documentElement.scrollWidth <= document.documentElement.clientWidth)","equals":true},{"shot":"card"}]'
done
yv api '{"op":"slack.me.remove","ref":"gone"}' --iso map-slack-remote --wait '{"op":"slack"}'
yv iso down --name map-slack-remote
yv api '{"op":"host.remove","hostId":"{{slack_server}}"}' --wait '{"op":"hosts"}'
```

### double-click-on-disconnect-only-asks

Viewports: both
A double click on Disconnect (the owner's own Slack) or on a trusted person's
Remove leaves the ask up and changes nothing. Each turns into its Confirm in
the same button, so the second click of a double click lands on it; it used
to answer it, and his Slack app was deleted or the person lost tool use at
once (like #519 for a session's Delete, #530 for a connector's Remove). The
eval sends what a browser sends for a double click: two mousedown, mouseup,
click runs at the same point, the second with `detail: 2`. A separate click
on Confirm still removes the person and disconnects. Each viewport connects
first and trusts a person of its own (earlier recipes trust UOWNER
under its ID), so the recipe runs alone too; it comes last, as it disconnects.

```sh
for vp in desktop mobile; do
yv api '{"op":"slack.grant","token":"xoxe-1-TEST-refresh","me":true,"ref":"grant-'"$vp"'"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.me.userToken","token":"xoxp-you-TEST","ref":"user-'"$vp"'"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.me.appToken","token":"xapp-1-you-TEST","ref":"app-'"$vp"'"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.allow","user":"U0TESTDBL","name":"TEST-Doubler","ref":"allow-'"$vp"'"}' --wait '{"op":"slack"}'
# Connecting again imports again: its dialog is closed, as he would close it.
for i in $(seq 100); do yv state --full 2>/dev/null | grep -q D0ANA && break; sleep 0.2; done
yv api '{"op":"slack.inbox.sync.seen"}'
yv drive connectors --viewport "$vp" --steps '[{"expect": {"css": ".slack-card"}, "text": "As @test-owner in TEST-workspace"}, {"expect": {"css": ".slack-card .connector", "hasText": "TEST-Doubler"}, "text": "Can request tool use"}, {"eval": "(async () => { const b = [...document.querySelectorAll(\"button\")].find((x) => x.getAttribute(\"aria-label\") === \"Remove TEST-Doubler\"); b.scrollIntoView({ block: \"center\" }); const r = b.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2; const click = (el, detail) => { for (const type of [\"mousedown\", \"mouseup\", \"click\"]) el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window, button: 0, clientX: x, clientY: y, detail })); }; click(b, 1); await new Promise((res) => setTimeout(res, 0)); const second = document.elementFromPoint(x, y).closest(\"button\"); const label = second ? second.getAttribute(\"aria-label\") : \"none\"; second && click(second, 2); await new Promise((res) => setTimeout(res, 1500)); return \"second click hit: \" + label; })()"}, {"expect": "role:button:Confirm removing TEST-Doubler"}, {"expect": {"css": ".slack-card .connector", "hasText": "TEST-Doubler"}}, {"eval": "(async () => { const b = [...document.querySelectorAll(\"button\")].find((x) => x.getAttribute(\"aria-label\") === \"Disconnect your Slack\"); b.scrollIntoView({ block: \"center\" }); const r = b.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2; const click = (el, detail) => { for (const type of [\"mousedown\", \"mouseup\", \"click\"]) el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window, button: 0, clientX: x, clientY: y, detail })); }; click(b, 1); await new Promise((res) => setTimeout(res, 0)); const second = document.elementFromPoint(x, y).closest(\"button\"); const label = second ? second.getAttribute(\"aria-label\") : \"none\"; second && click(second, 2); await new Promise((res) => setTimeout(res, 1500)); return \"second click hit: \" + label; })()"}, {"expect": "role:button:Confirm disconnecting your Slack"}, {"expect": {"css": ".slack-card"}, "text": "As @test-owner in TEST-workspace"}, {"shot": "double-click-asks"}, {"click": "role:button:Confirm removing TEST-Doubler"}, {"expect": {"css": ".slack-card .connector", "hasText": "TEST-Doubler"}, "count": 0}, {"click": "role:button:Confirm disconnecting your Slack"}, {"expect": {"css": ".slack-card .connector-account-state"}, "text": "Not connected"}]'
done
```

### cached-threads-and-mentions

Cached replies and mentions remain available to existing clients. A live
reply from an unimported channel retains its author, preview and focus
timestamp, as do a DM reply and a standalone mention.

```sh
yv api '{"op":"slack.grant","token":"xoxe-1-TEST-refresh","me":true,"ref":"grant"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.me.userToken","token":"xoxp-you-TEST","ref":"user"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.me.appToken","token":"xapp-1-you-TEST","ref":"app"}' --wait '{"op":"slack"}'
for i in $(seq 100); do yv state --full 2>/dev/null | grep -q D0ANA && break; sleep 0.2; done
TS=$(yv api '{"op":"slack.inbox.messages","team":"T0TEST","channel":"D0ANA"}' --wait '{"op":"slack.inbox.messages"}' | jq -er '.reply.messages[] | select(.text | startswith("TEST-lunch tomorrow")) | .ts')
curl -fsS "$(v slack)/_fake/message" -H 'Content-Type: application/json' -d "$(jq -nc --arg root "$TS" '{app:"you",channel:"D0ANA",user:"UANA",thread_ts:$root,text:"<@UOWNER> TEST-thread mention"}')"
curl -fsS "$(v slack)/_fake/message" -H 'Content-Type: application/json' -d '{"app":"you","channel":"D0ANA","user":"UANA","text":"<@UOWNER> TEST-standalone mention"}'
yv api '{"op":"slack.inbox.import","channel":"C0GENERAL","on":false,"ref":"threads-off"}' --wait '{"op":"slack.inbox.imported"}'
CHANNEL_TS=$(curl -fsS "$(v slack)/_fake/message" -H 'Content-Type: application/json' -d '{"app":"you","channel":"C0GENERAL","user":"UANA","text":"*Urgent* TEST-channel thread","reply_count":1}' | jq -er .ts)
curl -fsS "$(v slack)/_fake/message" -H 'Content-Type: application/json' -d "$(jq -nc --arg root "$CHANNEL_TS" '{app:"you",channel:"C0GENERAL",user:"UANA",thread_ts:$root,text:"<@UOWNER> TEST-channel reply"}')"
for i in $(seq 100); do yv api '{"op":"slack.inbox.threads"}' --wait '{"op":"slack.inbox.threads"}' | jq -e '.reply.threads | any(.channel == "C0GENERAL" and .preview == "*Urgent* TEST-channel thread" and .mention != null)' > /dev/null && break; sleep 0.1; done
yv api '{"op":"slack.inbox.threads"}' --wait '{"op":"slack.inbox.threads"}' | jq -e --arg dm "$TS" --arg channel "$CHANNEL_TS" '
  .reply.threads as $threads |
  ($threads | any(.channel == "D0ANA" and .thread == $dm and .mention != null)) and
  ($threads | any(.channel == "D0ANA" and .mention != null and (.preview | contains("TEST-standalone mention")))) and
  ($threads | any(.thread == $channel and .author == "TEST-Ana" and .preview == "*Urgent* TEST-channel thread" and .mention != null))'
```

### search-slack-and-open-agent-work

Viewports: both
Search a cached message in an unimported Slack channel, open the exact
thread, then open the agent's work for that thread and return to Slack. The
thread stays visible next to the agent's work on desktop.

```sh
yv api '{"op":"slack.grant","token":"xoxe-1-TEST-refresh","agentId":"{{reviewer}}","origin":"http://127.0.0.1","ref":"grant"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.app.botToken","agentId":"{{reviewer}}","token":"xoxb-agent-TEST","ref":"bot"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.app.appToken","agentId":"{{reviewer}}","token":"xapp-1-agent-TEST","ref":"app"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.grant","token":"xoxe-1-TEST-refresh","me":true,"ref":"grant"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.me.userToken","token":"xoxp-you-TEST","ref":"user"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.me.appToken","token":"xapp-1-you-TEST","ref":"app"}' --wait '{"op":"slack"}'
for i in $(seq 100); do curl -sf "$(v slack)/_fake/state" | jq -e '.connections >= 2' > /dev/null && break; sleep 0.1; done
yv api '{"op":"slack.allow","user":"UOWNER","name":"TEST-Owner"}' --wait '{"op":"slack"}'
TS=$(curl -sf -XPOST "$(v slack)/_fake/message" -d '{"app":"you","user":"UOWNER","channel":"C0GENERAL","text":"<@UAGENT> TEST-triage the release checklist"}' | jq -er .ts)
curl -sf -XPOST "$(v slack)/_fake/message" -d "$(jq -nc --arg ts "$TS" '{app:"agent",user:"UOWNER",channel:"C0GENERAL",ts:$ts,text:"<@UAGENT> TEST-triage the release checklist"}')"
for i in $(seq 100); do curl -sf "$(v slack)/_fake/state" | jq -e --arg ts "$TS" '.reactions[$ts] == ["white_check_mark"]' > /dev/null && break; sleep 0.1; done
for i in $(seq 100); do yv state --full | jq -e '.snapshot.slackInbox | any(.id == "D0ANA")' > /dev/null && break; sleep 0.1; done
yv api '{"op":"slack.inbox.sync.seen"}'
yv drive new --steps '[{"press":"Meta+k"},{"fill":"role:combobox:Search sessions, pages and Slack","value":"triage the release checklist"},{"expect":{"css":".navigation-option","hasText":"Slack message"}},{"shot":"slack-search"},{"click":{"css":".navigation-option","hasText":"Slack message","nth":0}},{"expect":"css:.slack-thread .slack-message-focused","text":"TEST-triage the release checklist"},{"expect":"css:.slack-work-bar","text":"TEST-Reviewer"},{"shot":"thread-work-entry"},{"click":{"css":".slack-work-bar button","hasText":"TEST-Reviewer"}},{"expect":"css:.thread .user-message","text":"TEST-triage the release checklist"},{"expect":"css:.thread","text":"Echo:"},{"expect":"css:.slack-work-bar","text":"Private agent work"},{"eval":"(() => { const pane = document.querySelector(\".slack-thread\"); return (pane.getBoundingClientRect().width > 0) === (innerWidth > 700); })()","equals":true},{"shot":"agent-work"},{"click":"role:button:Back to Slack thread"},{"expect":"css:.slack-thread .slack-message-focused","text":"TEST-triage the release checklist"}]'
```

### shared-identity-order

The hub can reconnect and immediately disconnect its Slack account. In a
single WebSocket write, every shared identity must arrive in order and a
fresh connection must see no identity after the final withdrawal.

```sh
CARGO_BUILD_JOBS=2 cargo test -p yardd --test slack shared_slack_identity_updates
```

### shared-owner-dm

Viewports: both
Open an agent connected to Slack and send from Crew. The DM gets the
new prompt and its answer. A new Slack DM from the installer appears in that
same agent session, and the reply lands in the main Slack DM.

```sh
yv api '{"op":"slack.grant","token":"xoxe-1-TEST-refresh","agentId":"{{reviewer}}","origin":"http://127.0.0.1","ref":"grant"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.app.botToken","agentId":"{{reviewer}}","token":"xoxb-agent-TEST","ref":"bot"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.app.appToken","agentId":"{{reviewer}}","token":"xapp-1-agent-TEST","ref":"app"}' --wait '{"op":"slack"}'
for i in $(seq 100); do curl -sf "$(v slack)/_fake/state" | jq -e '.connections >= 1' > /dev/null && break; sleep 0.1; done
printf '%s\n' '{"Can you draft a release checklist?":"I drafted a checklist for the release.","Add a step to verify the public beta.":"Added a public beta check to the checklist."}' > "$(v fake)/prompt-replies.json"
yv drive new --viewport desktop --steps '[{"press":"Meta+k"},{"fill":"role:combobox:Search sessions, pages and Slack","value":"TEST-Reviewer"},{"click":{"css":".navigation-option","hasText":"TEST-Reviewer"}},{"expect":"text:Text messages sync with your Slack DM."},{"fill":"label:Message","value":"Can you draft a release checklist?"},{"click":"role:button:Send"},{"expect":"css:.thread","text":"I drafted a checklist for the release."}]'
for i in $(seq 100); do curl -sf "$(v slack)/_fake/state" | jq -e '[.posts[] | select(.channel == "D0OWNER" and (.text | (contains("Can you draft a release checklist?") or contains("I drafted a checklist for the release."))))] | length == 2' > /dev/null && break; sleep 0.1; done
curl -sf "$(v slack)/_fake/state" | jq -e '[.posts[] | select(.channel == "D0OWNER" and (.text | (contains("Can you draft a release checklist?") or contains("I drafted a checklist for the release."))))] | length == 2'
TS=$(curl -sf -XPOST "$(v slack)/_fake/message" -d '{"app":"agent","channel":"D0OWNER","user":"UOWNER","text":"Add a step to verify the public beta."}' | jq -er .ts)
for i in $(seq 100); do curl -sf "$(v slack)/_fake/state" | jq -e --arg ts "$TS" '.reactions[$ts] == ["white_check_mark"]' > /dev/null && break; sleep 0.1; done
curl -sf "$(v slack)/_fake/state" | jq -e --arg ts "$TS" '.reactions[$ts] == ["white_check_mark"]'
curl -sf "$(v slack)/_fake/state" | jq -e 'any(.posts[]; .channel == "D0OWNER" and .thread_ts == null and .text == "Added a public beta check to the checklist.")'
yv drive new --steps '[{"eval":"window.__CREW_APP_MENU__ = true; true","equals":true},{"press":"Meta+k"},{"fill":"role:combobox:Search sessions, pages and Slack","value":"TEST-Reviewer"},{"click":{"css":".navigation-option","hasText":"TEST-Reviewer"}},{"expect":"css:.thread","text":"I drafted a checklist for the release."},{"expect":"css:.thread .origin-slack","text":"Via Slack"},{"expect":"css:.thread","text":"Add a step to verify the public beta."},{"expect":"css:.thread","text":"Added a public beta check to the checklist."},{"expect":"text:Text messages sync with your Slack DM."},{"shot":"shared-owner-dm"}]'
```

### prompts-to-a-mate-on-a-host-post-as-you

Viewports: both
His Slack is this yardd's (his Mac); TEST-Far runs on a host (TEST-slack-box,
a second isolated yardd on the same fake Slack) with its own app there. This
yardd shares his Slack identity with the host, so a prompt typed here to
TEST-Far goes into its Slack DM as him, with his user token and no "You, from
Crew" line, and Connectors says so for that host.

```sh
yv var set slack_remote_port "$(yv iso up --name map-slack-remote --env "YARD_SLACK_API=$(v slack)/api/,YARD_ALLOW_ORIGIN=https://yard.test" | jq -r .iso.port)"
yv api '{"op":"host.add","name":"TEST-slack-box","kind":"direct","url":"ws://127.0.0.1:{{slack_remote_port}}/ws"}' --wait '{"op":"hosts","hosts":[{"name":"TEST-slack-box","status":"connected","ownAgents":true}]}' --save slack_box='hosts[name=TEST-slack-box].id'
yv api '{"op":"agent.save","agent":{"name":"TEST-Far","engine":"codex","model":"fake-fast","effort":"low","color":"teal","about":"TEST-runs on the server","host":"{{slack_box}}"},"ref":"far-owner"}' --wait '{"op":"agent.saved"}' --save far=agent.id
yv api '{"op":"slack.grant","token":"xoxe-1-TEST-refresh","agentId":"{{far}}","origin":"http://127.0.0.1","ref":"grant-far-owner"}' --wait '{"op":"slack","ref":"grant-far-owner"}'
yv api '{"op":"slack.app.botToken","agentId":"{{far}}","token":"xoxb-agent-2-TEST","ref":"bot-far-owner"}' --wait '{"op":"slack","ref":"bot-far-owner"}'
yv api '{"op":"slack.app.appToken","agentId":"{{far}}","token":"xapp-1-agent-TEST","ref":"app-far-owner"}' --wait '{"op":"slack","ref":"app-far-owner"}'
yv api '{"op":"slack.grant","token":"xoxe-1-TEST-refresh","me":true,"ref":"grant-owner"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.me.userToken","token":"xoxp-you-TEST","ref":"user-owner"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.me.appToken","token":"xapp-1-you-TEST","ref":"app-owner"}' --wait '{"op":"slack"}'
for i in $(seq 100); do yv state --full 2>/dev/null | grep -q '"ownerPost":{' && break; sleep 0.2; done
yv api '{"op":"agent.ask","agentId":"{{far}}","text":"TEST-first words","ref":"ask-far-owner"}' --wait '{"op":"created","ref":"ask-far-owner"}' --save far_chat=sessionId
yv api '{"op":"session.send","sessionId":"{{far_chat}}","text":"TEST-typed on the Mac"}'
for i in $(seq 100); do curl -s "$(v slack)/_fake/state" | jq -e '[.calls[] | select(.method == "chat.postMessage" and .token == "user" and .params.text == "TEST-typed on the Mac")] | length == 1' > /dev/null && break; sleep 0.2; done
curl -s "$(v slack)/_fake/state" | jq -e '[.calls[] | select(.method == "chat.postMessage" and .token == "user" and .params.text == "TEST-typed on the Mac")] | length == 1'
curl -s "$(v slack)/_fake/state" | jq -e '[.posts[] | select((.text // "") | startswith("*You, from Crew*"))] | length == 0'
yv drive connectors --viewport both --steps '[{"expect":"text:Prompts to mates on TEST-slack-box"},{"eval":"document.querySelector(\".slack-posting-as-you .connector-via\").textContent","equals":"post in Slack as you"},{"eval":"(() => { document.querySelector(\".slack-posting-as-you\").scrollIntoView({ block: \"center\" }); return true; })()","equals":true},{"shot":"posting-as-you"}]'
```

### a-mates-slack-dm-is-the-mate

Viewports: both
His own Slack lists his DM with a mate's app (the fake's D0OWNER, a DM with
the bot UAGENT) like any DM, but in Crew that DM is the mate's conversation:
one row, the mate's, and no second "TEST-Reviewer" under Slack; Cmd-K offers
the mate, not the DM; a link to the DM opens the mate with its row
highlighted; and once the mate's conversation is open, the DM's unread
count in his Slack is read too.

```sh
yv api '{"op":"slack.grant","token":"xoxe-1-TEST-refresh","agentId":"{{reviewer}}","origin":"http://127.0.0.1","ref":"grant"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.app.botToken","agentId":"{{reviewer}}","token":"xoxb-agent-TEST","ref":"bot"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.app.appToken","agentId":"{{reviewer}}","token":"xapp-1-agent-TEST","ref":"app"}' --wait '{"op":"slack"}'
for i in $(seq 100); do curl -sf "$(v slack)/_fake/state" | jq -e '.connections >= 1' > /dev/null && break; sleep 0.1; done
printf '%s\n' '{"Can you draft a release checklist?":"I drafted a checklist for the release."}' > "$(v fake)/prompt-replies.json"
yv drive new --viewport desktop --steps '[{"press":"Meta+k"},{"fill":"role:combobox:Search sessions, pages and Slack","value":"TEST-Reviewer"},{"click":{"css":".navigation-option","hasText":"TEST-Reviewer"}},{"fill":"label:Message","value":"Can you draft a release checklist?"},{"click":"role:button:Send"},{"expect":"css:.thread","text":"I drafted a checklist for the release."}]'
# His Slack imports afresh, after the mate's DM has its new answer (in a run
# of the whole area it is connected already, with another bot's view of D0OWNER).
yv api '{"op":"slack.me.remove","ref":"fresh"}' --wait '{"op":"slack"}' || true
yv api '{"op":"slack.grant","token":"xoxe-1-TEST-refresh","me":true,"ref":"grant-me"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.me.userToken","token":"xoxp-you-TEST","ref":"user"}' --wait '{"op":"slack"}'
yv api '{"op":"slack.me.appToken","token":"xapp-1-you-TEST","ref":"app"}' --wait '{"op":"slack"}'
for i in $(seq 100); do yv state --full 2>/dev/null | jq -e '.snapshot.slackInbox | any(.id == "D0OWNER" and .peer == "UAGENT" and .unread > 0)' > /dev/null && break; sleep 0.2; done
yv state --full | jq -e '.snapshot.slackInbox | any(.id == "D0OWNER" and .peer == "UAGENT" and .unread > 0)'
ONE='[{"expect":{"role":"button","name":"Actions for TEST-Reviewer","exact":true},"count":1},{"expect":{"css":".agent-row","hasText":"TEST-Reviewer"}},{"expect":"css:.slack-dms","count":0},{"expect":{"css":".slack-dms .slack-row","hasText":"TEST-Reviewer"},"count":0}]'
OPEN='[{"eval":"(location.hash = \"#/slack/T0TEST/D0OWNER\", true)","equals":true},{"expect":"text:Text messages sync with your Slack DM."},{"expect":"css:.thread","text":"I drafted a checklist for the release."},{"eval":"location.hash.startsWith(\"#/agents/\")","equals":true},{"expect":{"css":".agent-row.active","hasText":"TEST-Reviewer"},"count":1},{"expect":"css:.slack-row.active","count":0}]'
PALETTE='[{"press":"Meta+k"},{"fill":"role:combobox:Search sessions, pages and Slack","value":"TEST-Reviewer"},{"expect":{"css":".navigation-option","hasText":"TEST-Reviewer"}},{"expect":{"css":".navigation-option","hasText":"Slack"},"count":0},{"press":"Escape"}]'
yv drive new --viewport desktop --steps "$(jq -nc --argjson one "$ONE" --argjson open "$OPEN" --argjson palette "$PALETTE" '$one + [{"shot":"one-row"}] + $palette + $open + [{"shot":"dm-is-the-mate"}]')"
yv drive new --viewport mobile --steps "$(jq -nc --argjson one "$ONE" --argjson open "$OPEN" '[{"click":"role:button:Open sessions"}] + $one + [{"shot":"one-row"}] + $open + [{"shot":"dm-is-the-mate"}]')"
for i in $(seq 100); do yv state --full 2>/dev/null | jq -e '.snapshot.slackInbox | any(.id == "D0OWNER" and .unread == 0)' > /dev/null && break; sleep 0.2; done
yv state --full | jq -e '.snapshot.slackInbox | any(.id == "D0OWNER" and .unread == 0)'
```

### a-mirrored-prompt-stays-out-of-the-queue

Viewports: both
A Crew prompt appears once while the mate is working. Slack echoes the
mirrored DM with its original timestamp, and the echo stays out of the queue.

```sh
yv api '{"op":"slack.grant","token":"xoxe-1-TEST-refresh","agentId":"{{reviewer}}","origin":"http://127.0.0.1","ref":"grant-echo"}' --wait '{"op":"slack","ref":"grant-echo"}'
yv api '{"op":"slack.app.botToken","agentId":"{{reviewer}}","token":"xoxb-agent-TEST","ref":"bot-echo"}' --wait '{"op":"slack","ref":"bot-echo"}'
yv api '{"op":"slack.app.appToken","agentId":"{{reviewer}}","token":"xapp-1-agent-TEST","ref":"app-echo"}' --wait '{"op":"slack","ref":"app-echo"}'
yv api '{"op":"slack.grant","token":"xoxe-1-TEST-refresh","me":true,"ref":"grant-echo-owner"}' --wait '{"op":"slack","ref":"grant-echo-owner"}'
yv api '{"op":"slack.me.userToken","token":"xoxp-you-TEST","ref":"user-echo-owner"}' --wait '{"op":"slack","ref":"user-echo-owner"}'
yv api '{"op":"slack.me.appToken","token":"xapp-1-you-TEST","ref":"app-echo-owner"}' --wait '{"op":"slack","ref":"app-echo-owner"}'
for i in $(seq 100); do
  yv state --full | jq -e --arg id "$(v reviewer)" '.snapshot.slack.agentApps[$id].state == "connected"' >/dev/null && break
  sleep 0.1
done
yv api '{"op":"agent.ask","agentId":"{{reviewer}}","text":"TEST-check the queue [slow]"}' --wait '{"op":"created"}' --save echo_sid=sessionId
mirror() { curl -sf "$(v slack)/_fake/state" | jq -ec '.posts[] | select(.channel == "D0OWNER" and .app == "you" and .text == "TEST-check the queue [slow]") | {app:"agent", channel, user:"UOWNER", ts, text}'; }
for i in $(seq 100); do mirror >/dev/null && break; sleep 0.1; done
ACK=$(curl -sf -XPOST "$(v slack)/_fake/message" -d "$(mirror)" | jq -er '.envelopes[0]')
for i in $(seq 100); do
  curl -sf "$(v slack)/_fake/state" | jq -e --arg ack "$ACK" '.acks | index($ack)' >/dev/null && break
  sleep 0.1
done
STEPS='[{"click":"css:.agent-card[aria-label=\"TEST-Reviewer\"] .agent-message"},{"expect":"css:.thread","text":"Working"},{"expect":{"css":".thread .bubble","hasText":"TEST-check the queue [slow]"},"count":1},{"shot":"while-working"},{"expect":"css:.pending-row","count":0}]'
for vp in desktop mobile; do
  yv drive agents --viewport "$vp" --steps "$STEPS" --out ".verify/slack-echo-$vp"
done
yv api '{"op":"session.interrupt","sessionId":"{{echo_sid}}"}' --wait '{"op":"event","event":{"type":"turn_completed"}}'
```

### opening-a-mate-shows-its-conversation

Viewports: both
Opening a mate with an existing conversation keeps its Slack thread list out
of the conversation. The dedicated Slack sessions button still opens the list.
A thread can be pinned from that list, reopened from Pinned, and unpinned
from its sidebar row menu.

```sh
yv api '{"op":"slack.grant","token":"xoxe-1-TEST-refresh","agentId":"{{reviewer}}","ref":"mate-open-grant","origin":"http://127.0.0.1"}' --wait '{"op":"slack","ref":"mate-open-grant"}'
yv api '{"op":"slack.app.botToken","agentId":"{{reviewer}}","token":"xoxb-agent-TEST","ref":"mate-open-bot"}' --wait '{"op":"slack","ref":"mate-open-bot"}'
yv api '{"op":"slack.app.appToken","agentId":"{{reviewer}}","token":"xapp-1-agent-TEST","ref":"mate-open-app"}' --wait '{"op":"slack","ref":"mate-open-app"}'
for i in $(seq 100); do curl -sf "$(v slack)/_fake/state" | jq -e '.connections >= 1' >/dev/null && break; sleep 0.1; done
TS=$(curl -sf -XPOST "$(v slack)/_fake/message" -d '{"app":"agent","user":"UOWNER","channel":"C0GENERAL","text":"<@UAGENT> TEST-mate open thread"}' | jq -er .ts)
for i in $(seq 100); do curl -sf "$(v slack)/_fake/state" | jq -e --arg ts "$TS" '.reactions[$ts] == ["white_check_mark"]' >/dev/null && break; sleep 0.1; done
curl -sf "$(v slack)/_fake/state" | jq -e --arg ts "$TS" '.reactions[$ts] == ["white_check_mark"]'
yv api '{"op":"agent.ask","agentId":"{{reviewer}}","text":"TEST-mate open chat"}' --wait '{"op":"created"}'
yv drive agents --out .verify/mate-open --steps '[{"click":"css:.agent-card[aria-label=\"TEST-Reviewer\"] .agent-message"},{"expect":"css:.thread","text":"Echo: TEST-mate open chat"},{"shot":"conversation"},{"expect":"css:.thread .agent-places","count":0},{"click":"role:button:Slack sessions"},{"expect":"role:heading:Slack sessions"},{"expect":{"css":".agent-session-row","hasText":"#general · thread"}},{"shot":"slack-sessions"}]'
for vp in desktop mobile; do
  STEPS=$(jq -nc --arg vp "$vp" '
    "#sidebar .drop-zone:has(> [aria-label=Pinned])" as $pinned |
    {css:($pinned + " .session-row"),hasText:"#general · thread"} as $thread |
    (if $vp == "mobile" then [{click:"role:button:Open sessions"}] else [] end) as $drawer |
    [{click:"css:.agent-card[aria-label=\"TEST-Reviewer\"] .agent-message"},
     {click:"role:button:Slack sessions"},
     {expect:{css:"#sidebar .session-row",hasText:"#general · thread"},count:0},
     {eval:"window.pinnedThread = document.querySelector(\".agent-session-row strong a\").hash"},
     {click:"role:button:Pin to sidebar"},
     {expect:"role:button:Unpin from sidebar"}] + $drawer +
    [{expect:$thread, count:1}, {shot:"pinned"}, {click:$thread},
     {expect:"css:.thread",text:"From TEST-Owner on Slack · #general"},
     {expect:"css:.thread",text:"TEST-mate open thread"},
     {eval:"location.hash === window.pinnedThread",equals:true}, {reload:true}] + $drawer +
    [{expect:$thread,count:1},
     {click:{css:($pinned + " .row-more[aria-label^=\"Actions for #general · thread\"]")}},
     {click:"role:menuitem:Unpin"},
     {expect:{css:"#sidebar .session-row",hasText:"#general · thread"},count:0}]')
  yv drive agents --viewport "$vp" --out ".verify/mate-pin-$vp" --steps "$STEPS"
done
```

## Gotchas

- The land gate's secret check (`tools/verify/src/land.ts`, `SECRET_TEXT`) blocks
  a PR whose added lines hold `xoxb-`/`xoxp-` plus 20 or more characters,
  fake or not. Recipes use the fake's short tokens (`xoxb-agent-TEST`,
  `xapp-1-you-TEST`).
- Recipes share one daemon and one fake, in order: `an-agents-own-slack-app`
  needs a workspace with no configuration token yet (it fills the token
  field), so anything that grants one comes after it. Later recipes set up
  what they need through the API (a grant, TEST-Reviewer's app with its bot
  token pasted), so each also runs alone.
- The fake has one second bot (UAGENT2, `xoxb-agent-2-TEST`), shared by
  TEST-Far in `call-an-agent-on-another-host` and TEST-Reviewer Two in
  `pick-an-agent-with-the-keys`; the inbox names `<@UAGENT2>` after the
  agent that took it last. So the keys recipe comes after the one that reads
  the name TEST-Far, and checks Slack's posts by bot id, not by name.
- The first import keeps its progress and result in the Slack card. The
  fast fake normally completes before the first browser visit.
- Threads sees live messages from every channel, but only DMs, imported
  channels and channels opened from a thread have their 60 days loaded. An
  older mention in a channel that was never imported or opened is not in the
  local inbox yet.
- yv's browser blocks every address but its own yardd, so a person's picture
  never loads in a recipe: the page falls back to initials, and recipes
  check the address the daemon keeps, not the drawn image.
- His Slack reaches a window only through a yardd that window's own yardd
  has as a host: the Mac app shows the server's, the server never shows a
  Mac's (it does not connect to it). Connect it on the yardd that is always
  on. With one connected here and one on a host, this yardd's own wins.
- Every agent's app in the fake is the same bot on the same socket, and an
  app watches each channel it is in, so an alert reaches every app that is
  connected and each agent answers it (in Slack each agent's app is its own
  and only hears the channels it was added to). `a-watched-channel` counts
  one answer, so it removes TEST-Reviewer's app first; run after recipes
  that gave it one, it used to count two.
- Files: the fake's picture is a real 8-pixel PNG, its video and other
  files a few bytes of text under that name, so a recipe sees the player
  appear with a `blob:` source but nothing plays. Not driven: a paste or a
  drop of a file (the paperclip's input is), a file past the 10 MB the
  socket carries or the 25 MB yardd fetches, and Slack coming back from its
  approval page (the recipe pastes the user token again, as the first
  connection does).
- Not covered here (no real Slack can be reached from tests): a real
  workspace's events, rate limits and Slack's own manifest import, update
  and icon upload. The install redirect to an https address from an http
  window is covered by `tests/slack.rs` (YARD_ALLOW_ORIGIN) and here through
  the public address; the browser is never sent to Slack.
