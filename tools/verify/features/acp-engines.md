# OpenCode, Grok, Gemini and Antigravity

OpenCode (`opencode acp`), Grok (`grok agent stdio`), Gemini (`gemini --acp`) and Antigravity (`agy acp`) run through yardd's
ACP driver. Where their CLI is installed, the account picker lists its identities and the separate model picker lists its models; a session on either streams its reply,
asks before commands and edits (Ask first), and takes the approval like the
other engines. Messages sent mid-turn wait for the next turn: neither engine
takes input inside a running one. The scripted `opencode` and `grok` in
`apps/daemon/tests/fake-codex` stand in for these engines; `[cmd]`, `[edit]`,
`[think]`, `[slow]`, `[stuck]`, `[fail]` work as for the fake Codex. Gemini exposes models and modes on session/new instead of configOptions. Antigravity lists each model once per effort on session/new; the picker shows one model with its efforts. Its fake `agy` also answers `[question]` with a question asked through the permission method, as agy does.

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

### picker-lists-opencode-and-grok

Expect at both viewports: the account picker lists OpenCode, Grok and Gemini identities. Choosing Grok opens its own model list.

```sh
STEPS='[{"click":"css:.account-trigger"},{"expect":{"role":"menuitemradio","name":"OpenCode · Default"}},{"expect":{"role":"menuitemradio","name":"Gemini · Default"}},{"click":{"role":"menuitemradio","name":"Grok · Default"}},{"click":"css:button[aria-label^=\"Model \"]"},{"expect":{"css":".picker-model","hasText":"Fake Large"}},{"shot":"picker"}]'
yv drive new --viewport desktop --steps "$STEPS"
yv drive new --viewport mobile --steps "$(jq -nc --argjson steps "$STEPS" '[{"click":"role:button:Session setup"}] + $steps')"
```

### opencode-session-streams-a-reply

Expect at both viewports: a session started on OpenCode's free model answers
"Echo: <prompt>" and its row names the model.

```sh
PICK='[{"click":"css:.account-trigger"},{"click":{"role":"menuitemradio","name":"OpenCode · Default"}},{"click":"css:button[aria-label^=\"Model \"]"},{"click":{"css":".picker-model","hasText":"Fake Free"}}]'
REST='[{"fill":"label:Message","value":"TEST-hello from OpenCode"},{"click":"role:button:Send"},{"expect":"css:.thread","text":"Echo: TEST-hello from OpenCode","timeout":15000},{"shot":"opencode-session"}]'
yv drive new --viewport desktop --steps "$(jq -nc --argjson a "$PICK" --argjson b "$REST" '$a + $b')"
yv drive new --viewport mobile --steps "$(jq -nc --argjson a "$PICK" --argjson b "$REST" '[{"click":"role:button:Session setup"}] + $a + [{"press":"Escape"}] + $b')"
```

### grok-command-asks-first

Expect at both viewports: a Grok session in Ask first shows the command's
approval card; Allow once runs it and the reply follows.

```sh
PICK='[{"click":"css:.account-trigger"},{"click":{"role":"menuitemradio","name":"Grok · Default"}},{"click":"css:button[aria-label^=\"Model \"]"},{"click":{"css":".picker-model","hasText":"Fake Small"}}]'
REST='[{"fill":"label:Message","value":"[cmd] TEST-check with Grok"},{"click":"role:button:Send"},{"expect":"css:.thread","text":"Allow this command?","timeout":15000},{"shot":"approval"},{"click":"role:button:Allow once"},{"expect":"css:.thread","text":"Ran it.","timeout":15000}]'
yv drive new --viewport desktop --steps "$(jq -nc --argjson a "$PICK" --argjson b "$REST" '$a + $b')"
yv drive new --viewport mobile --steps "$(jq -nc --argjson a "$PICK" --argjson b "$REST" '[{"click":"role:button:Session setup"}] + $a + [{"press":"Escape"}] + $b')"
```

### opencode-hands-off-from-its-picker

Expect on desktop: inside an OpenCode session the picker folds Claude, Codex
and Grok into rows that say switching hands off.

Viewports: desktop

```sh
yv drive new --viewport desktop --steps '[{"click":"css:.account-trigger"},{"click":{"role":"menuitemradio","name":"OpenCode · Default"}},{"click":"css:button[aria-label^=\"Model \"]"},{"click":{"css":".picker-model","hasText":"Fake Free"}},{"fill":"label:Message","value":"TEST-hand-off source"},{"click":"role:button:Send"},{"expect":"css:.thread","text":"Echo: TEST-hand-off source","timeout":15000},{"click":"css:button[aria-label^=\"Model \"]"},{"expect":"role:button:Grok · 2 models · switching hands off"},{"expect":"role:button:Codex · 2 models · switching hands off"}]'
```

### queued-message-steers-opencode-and-returns-on-stop

Expect at both viewports: a message sent while an OpenCode turn runs is queued
with "Queued: the mate reads it after its current step" and a Steer button;
clicking Steer injects the chosen message into the active turn via
`_session/steering` while the other queued message stays queued; Stop gives
the remaining queued message back to the reply box.

```sh
for vp in mobile desktop; do
  yv api '{"op":"session.create","engine":"opencode","model":"opencode/fake-free","effort":"","cwd":"{{repo}}","worktree":true,"text":"[slow] TEST-opencode long job '$vp'"}' --wait '{"op":"created"}' --save oc_queue_sid=sessionId
  yv drive 'session:{{oc_queue_sid}}' --viewport $vp --steps '[{"expect":"css:.thread","text":"Working","timeout":15000},{"fill":"label:Message","value":"TEST-keep queued"},{"press":"Enter"},{"fill":"label:Message","value":"TEST-steer opencode"},{"press":"Enter"},{"expect":"css:.pending","text":"Queued: the mate reads it after its current step"},{"shot":"queued"},{"click":{"role":"button","name":"Steer","within":{"css":".pending-row","hasText":"TEST-steer opencode"}}},{"expect":"css:.thread","text":"TEST-steer opencode"},{"expect":"css:.pending","text":"TEST-keep queued"},{"expect":{"css":".pending-row","hasText":"TEST-steer opencode"},"count":0},{"shot":"steered"},{"click":{"role":"button","name":"Stop","exact":true}},{"expect":{"role":"button","name":"Stop","exact":true},"visible":false,"timeout":15000},{"expect":"label:Message","value":"TEST-keep queued"},{"expect":"css:.pending","count":0}]'
done
```

### gemini-picker-session-and-approval

Expect at both viewports: Gemini lists its session-discovered models; its
session streams a reply, asks before a command and takes Allow once.

```sh
PICK='[{"click":"css:.account-trigger"},{"click":{"role":"menuitemradio","name":"Gemini · Default"}},{"click":"css:button[aria-label^=\"Model \"]"},{"click":{"css":".picker-model","hasText":"Fake Small"}}]'
REST='[{"fill":"label:Message","value":"[cmd] TEST-check with Gemini"},{"click":"role:button:Send"},{"expect":"css:.thread","text":"Allow this command?","timeout":15000},{"shot":"gemini-approval"},{"click":"role:button:Allow once"},{"expect":"css:.thread","text":"Ran it.","timeout":15000}]'
yv drive new --viewport desktop --steps "$(jq -nc --argjson a "$PICK" --argjson b "$REST" '$a + $b + [{"expect":"role:button:Model Fake Small"},{"shot":"gemini-reply"}]')"
yv drive new --viewport mobile --steps "$(jq -nc --argjson a "$PICK" --argjson b "$REST" '[{"click":"role:button:Session setup"}] + $a + [{"press":"Escape"}] + $b + [{"click":"role:button:Session setup"},{"expect":"role:button:Model Fake Small"},{"shot":"gemini-reply"}]')"
```

### opencode-setup-chip-has-no-effort

Expect on phones: an OpenCode model without efforts shows no effort in the
Session setup chip, before and after the session starts. The chip used to
keep the last model's "· High" (and its label said High), squeezed onto two
lines, while the setup sheet itself had no Effort row.

Viewports: mobile

```sh
yv drive new --viewport mobile --steps '[{"click":"role:button:Session setup"},{"click":"css:.account-trigger"},{"click":{"role":"menuitemradio","name":"OpenCode · Default"}},{"click":"css:button[aria-label^=\"Model \"]"},{"click":{"css":".picker-model","hasText":"Fake Free"}},{"press":"Escape"},{"expect":"role:button:Session setup: Fake Free (OpenCode), Default, Ask first"},{"expect":"css:.composer-setup .setup-effort","count":0},{"shot":"new-chip"},{"fill":"label:Message","value":"TEST-opencode chip"},{"click":"role:button:Send"},{"expect":"css:.thread","text":"Echo: TEST-opencode chip","timeout":15000},{"expect":"role:button:Session setup: Fake Free (OpenCode), Default, Ask first"},{"expect":"css:.composer-setup .setup-effort","count":0},{"shot":"session-chip"}]'
```

### gemini-separate-account-terminal-login

Expect at both viewports: an added Gemini account is logged out and offers
its own terminal command and Check login. The long command wraps inside the
dialog. Closing it returns to Hosts without starting a model turn.

```sh
yv api '{"op":"account.add","engine":"gemini","name":"TEST-Gemini Work"}' --wait '{"op":"accounts"}'
yv drive hosts --steps '[{"click":"role:tab:Engine logins"},{"expect":{"css":".account-row","hasText":"TEST-Gemini Work"}},{"click":"role:button:Log in TEST-Gemini Work"},{"expect":"css:.login-command","text":"GEMINI_CLI_HOME="},{"expect":"role:button:Check login"},{"shot":"gemini-login"},{"click":"role:button:Close"}]'
```

### antigravity-picker-effort-and-question

Expect at both viewports: Antigravity lists its models with their efforts
(Fake Small takes Low and High), and a question it asks shows as a question
card whose answer reaches the agent (the daemon suite checks that Full access
does not answer it).

```sh
PICK='[{"click":"css:.account-trigger"},{"click":{"role":"menuitemradio","name":"Antigravity · Default"}},{"click":"css:button[aria-label^=\"Model \"]"},{"click":{"css":".picker-model","hasText":"fake-small"}}]'
REST='[{"fill":"label:Message","value":"[question] TEST-pick with Antigravity"},{"click":"role:button:Send"},{"expect":"css:.thread","text":"Which colour?","timeout":15000},{"click":"role:radio:Blue"},{"shot":"antigravity-question"},{"click":"role:button:Send answer"},{"expect":"css:.thread","text":"Picked q-blue","timeout":15000}]'
yv drive new --viewport desktop --steps "$(jq -nc --argjson a "$PICK" --argjson b "$REST" '$a + [{"expect":"css:button[aria-label^=\"Effort \"]"}] + $b + [{"shot":"antigravity-reply"}]')"
yv drive new --viewport mobile --steps "$(jq -nc --argjson a "$PICK" --argjson b "$REST" '[{"click":"role:button:Session setup"}] + $a + [{"press":"Escape"}] + $b + [{"shot":"antigravity-reply"}]')"
```

### antigravity-separate-account-terminal-login

Expect at both viewports: an added Antigravity account is logged out and
offers its own terminal command, which signs agy in to that account's
profile (`--gemini-dir`), and Check login. Closing it returns to Hosts
without starting a model turn.

```sh
yv api '{"op":"account.add","engine":"antigravity","name":"TEST-Antigravity Work"}' --wait '{"op":"accounts"}'
yv drive hosts --steps '[{"click":"role:tab:Engine logins"},{"expect":{"css":".account-row","hasText":"TEST-Antigravity Work"}},{"click":"role:button:Log in TEST-Antigravity Work"},{"expect":"css:.login-command","text":"--gemini-dir"},{"expect":"role:button:Check login"},{"shot":"antigravity-login"},{"click":"role:button:Close"}]'
```

### antigravity-steers-selected-queued-message

Expect at both viewports: Antigravity shows the Steer button on queued
messages; clicking Steer sends only the chosen message into the active turn
while the other queued message stays queued.

```sh
for vp in mobile desktop; do
  yv api '{"op":"session.create","engine":"antigravity","model":"fake-small","effort":"high","cwd":"{{repo}}","worktree":true,"text":"[slow] TEST-agy steer '$vp'"}' --wait '{"op":"created"}' --save agy_steer_sid=sessionId
  yv drive 'session:{{agy_steer_sid}}' --viewport $vp --steps '[{"expect":"css:.thread","text":"Working","timeout":15000},{"fill":"label:Message","value":"TEST-agy keep"},{"press":"Enter"},{"fill":"label:Message","value":"TEST-agy steer now"},{"press":"Enter"},{"expect":"css:.pending","text":"Queued: the mate reads it after its current step"},{"shot":"agy-steer-ready"},{"click":{"role":"button","name":"Steer","within":{"css":".pending-row","hasText":"TEST-agy steer now"}}},{"expect":"css:.thread","text":"TEST-agy steer now"},{"expect":"css:.pending","text":"TEST-agy keep"},{"expect":{"css":".pending-row","hasText":"TEST-agy steer now"},"count":0},{"shot":"agy-steered"},{"click":{"role":"button","name":"Stop","exact":true}},{"expect":{"role":"button","name":"Stop","exact":true},"visible":false,"timeout":15000}]'
done
```

## Gotchas

- OpenCode Go reports three usage windows. The bottom bar and Subscriptions show them, while scheduled runs do not use these figures. Gemini has no plan meters. Antigravity's Default reports a 5-hour and a weekly window per model group (`agy usage --json`, see `tools/verify/features/usage.md`); its added accounts report none. The scripted `agy` does not answer `usage`, so here it has a chip with no figures. Grok reports its credit allowance (`_x.ai/billing`), which the usage bar, Subscriptions and scheduled runs can read.
- The fake's OpenCode lists one model until a provider (`fakeprov`) is logged in; the logins area adds one.

- Gemini uses `gemini --acp`, its models come from session/new, and its scripted login is pre-seeded by iso up. Fresh Google login runs in a terminal on the selected host; the app checks it without a model turn.
- Antigravity's Default runs plain `agy acp` on the user's own sign-in; an added account runs `agy acp --gemini-dir <folder> --app-data-dir antigravity-acp` with `GEMINI_HOME`, `AGY_ACP_FORCE_FILE_STORAGE=1` and `SSH_CONNECTION`, or agy 1.5 would share one keyring sign-in. The fake `agy` refuses to start without them, or with an API key or Cloud project in its environment. Full access stays in agy's `default` mode (it has no bypass) and yardd allows what it asks; questions are never answered for the user.
- Below 700 px the account, model, effort and permission pickers fold into one `Session setup` chip (#290): a recipe that picks a model at mobile opens it first (`role:button:Session setup`), and closes it (`Escape`) before Send, which the open sheet covers. The four picker recipes ran one step list at both viewports and failed at mobile from 2026-11-19 until this was split per viewport.
