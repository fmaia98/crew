# Plan usage and the model picker's sections

Plan usage is a bar along the bottom of the window (Option A of the Claude Design review, 2026-11-27): one chip per account with its fullest window and the limit resets it holds (↻ n; the reset that expires first anywhere gets an amber dot). A chip opens its account's card: every window with its reset time, then each kind of reset with **Use**, an inline confirm (what drops to 0, which one is spent) and "Reset used · limits refilled". Subscriptions is the full page for usage, reset times and source hosts. Limits are shared across hosts and keep the existing report freshness rules. Models and accounts use separate composer controls.

The fakes hold resets like the owner's accounts on 2026-11-27: Claude Default one free full reset and two Fable resets (a spent monthly one counts as "1 used"), Codex two "Full reset" credits; spending one empties the windows it refills. Recipes that spend one run last.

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

### usage-bar-at-the-bottom

Viewports: both
The bar sits at the bottom of the main column, one chip per account, every
chip on screen without opening anything. The Codex chip opens its card with
both windows, at either viewport (a bottom sheet on the phone).

```sh
yv drive 'session:{{sid_echo}}' --viewport desktop --steps '[{"expect":"role:contentinfo:Plan usage","inViewport":true},{"expect":"role:button:Claude · Default usage","text":"47%"},{"expect":"role:button:Codex · Default usage","text":"34%"},{"expect":"role:button:Grok · Default usage","text":"23%"},{"eval":"(() => { const b = document.querySelector(\".usage-bar\").getBoundingClientRect(); return b.height <= 36 && Math.round(innerHeight - b.bottom) === 0; })()","equals":true},{"click":"role:button:Codex · Default usage"},{"expect":"role:dialog:Codex · Default","text":"12%"},{"expect":"role:dialog:Codex · Default","text":"34%"},{"expect":"role:dialog:Codex · Default","inViewport":true},{"eval":"Math.round(document.querySelector(\".usage-popover\").getBoundingClientRect().width)","equals":300},{"shot":"usage"}]'
yv drive 'session:{{sid_echo}}' --viewport mobile --steps '[{"expect":"role:contentinfo:Plan usage","inViewport":true},{"click":"role:button:Codex · Default usage"},{"expect":"role:dialog:Codex · Default","text":"12%"},{"expect":"role:dialog:Codex · Default","text":"34%"},{"eval":"(() => { const p = document.querySelector(\".usage-popover\").getBoundingClientRect(); return [p.left, p.right - innerWidth, p.bottom - innerHeight].map(Math.round).join(); })()","equals":"0,0,0"},{"shot":"usage"},{"press":"Escape"},{"expect":"role:dialog:Codex · Default","count":0}]'
```

### usage-bar-includes-opencode

Viewports: both
An installed OpenCode account has a bottom bar chip even before a Go key is connected.

```sh
yv drive new --steps '[{"click":"role:button:OpenCode · Default usage"},{"expect":"role:button:OpenCode · Default usage","inViewport":true},{"expect":"role:dialog:OpenCode · Default","text":"No OpenCode Go limits reported yet."},{"shot":"opencode-usage"}]'
```

### signed-in-opencode-go-usage

Viewports: both
An OpenCode 2 Console account fills the chip and the three windows without a separate Go key. Refresh reads the same account through the CLI without starting a turn.

```sh
yv iso up --name map-opencode-usage --env YARD_TEST_OPENCODE_V2=1
trap 'yv iso down --name map-opencode-usage >/dev/null' EXIT
yv api '{"op":"usage.refresh","engine":"opencode","ref":"opencode-go"}' --iso map-opencode-usage --wait '{"op":"usage.refreshed"}'
yv drive new --iso map-opencode-usage --steps '[{"expect":"role:button:OpenCode · Default usage","text":"42%"},{"click":"role:button:OpenCode · Default usage"},{"click":"role:button:Refresh usage"},{"expect":"role:dialog:OpenCode · Default","text":"42%"},{"expect":"role:dialog:OpenCode · Default","text":"17%"},{"expect":"role:dialog:OpenCode · Default","text":"9%"},{"expect":"css:.usage-card-limit","count":3},{"shot":"opencode-go-usage"}]'
```

### usage-card-claude

Viewports: both
Claude's card shows every reported window and the resets the account holds,
by kind, with when each must be used.

```sh
yv drive 'new' --viewport desktop --steps '[{"expect":"role:button:Claude · Default usage","text":"↻ 3"},{"click":"role:button:Claude · Default usage"},{"expect":"role:dialog:Claude · Default","text":"47%"},{"expect":"role:dialog:Claude · Default","text":"17%"},{"expect":"css:.usage-card-reset","text":"Full reset"},{"expect":{"css":".usage-card-reset","hasText":"Fable reset ×2"}},{"expect":"css:.usage-card-reset","text":"use by"},{"expect":"css:.usage-card-foot","text":"1 used"},{"shot":"claude-card"}]'
yv drive 'new' --viewport mobile --steps '[{"click":"role:button:Claude · Default usage"},{"expect":"role:dialog:Claude · Default","text":"47%"},{"expect":"role:dialog:Claude · Default","text":"17%"},{"expect":{"css":".usage-card-reset","hasText":"Fable reset ×2"}},{"eval":"document.documentElement.scrollWidth <= document.documentElement.clientWidth","equals":true},{"shot":"claude-card"}]'
```

### picker-has-no-meters

Viewports: both
Models have no plan meters; usage reports reset times in the account's card:
one per Codex window, the fake's second limit (TEST-Spark's week) included.

```sh
yv drive 'session:{{sid_echo}}' --viewport desktop --steps '[{"click":"role:button:Model Fake Fast"},{"expect":{"css":".picker-item","hasText":"Fake Fast"}},{"expect":"css:.model-popover [role=progressbar]","count":0},{"press":"Escape"},{"click":"role:button:Codex · Default usage"},{"expect":"css:.usage-reset","count":3},{"shot":"usage-reset-times"}]'
yv drive 'session:{{sid_echo}}' --viewport mobile --steps '[{"click":"role:button:Session setup"},{"click":"role:button:Model Fake Fast"},{"expect":{"css":".picker-item","hasText":"Fake Fast"}},{"expect":"css:.model-popover [role=progressbar]","count":0},{"press":"Escape"},{"press":"Escape"},{"click":"role:button:Codex · Default usage"},{"expect":"css:.usage-reset","count":3},{"shot":"usage-reset-times"}]'
```

### picker-other-engine-collapsed

In a Codex session the Claude models are folded into one row; clicking it opens them and Escape closes the picker.

```sh
yv drive 'session:{{sid_echo}}' --viewport desktop --steps '[{"click":"role:button:Model Fake Fast"},{"expect":{"css":".picker-fold","hasText":"Claude"}},{"expect":{"css":".picker-fold","hasText":"switching hands off"}},{"expect":{"role":"button","name":"Haiku 5.5","exact":true},"visible":false},{"click":{"css":".picker-fold"}},{"expect":{"role":"button","name":"Haiku 5.5","exact":true}},{"press":"Escape"},{"expect":{"css":".popover"},"visible":false}]'
```

### picker-current-model-marked

The current model is marked; effort is its own chip, whose menu marks the current one.

```sh
yv drive 'session:{{sid_echo}}' --viewport desktop --steps '[{"click":"role:button:Model Fake Fast"},{"expect":{"css":".picker-item.active","hasText":"Fake Fast"}},{"press":"Escape"},{"expect":"role:button:Effort Low"},{"click":"role:button:Effort Low"},{"expect":{"css":".effort-menu [aria-checked=\"true\"]","hasText":"Low"}},{"press":"Escape"}]'
```

### meters-zero-after-reset

Viewports: both
Past a reset, the 30-second clock redraws its limit as 0% and keeps unexpired
weekly usage, in the open card and on the chip.

```sh
yv drive 'session:{{sid_echo}}' --viewport desktop --steps '[{"click":"role:button:Codex · Default usage"},{"expect":"role:dialog:Codex · Default","text":"12%"},{"eval":"(() => { const real=Date.now; Date.now=() => real()+3*3600*1000; return true; })()","equals":true},{"wait":31000},{"expect":"role:dialog:Codex · Default","text":"0%"},{"expect":"role:dialog:Codex · Default","text":"34%"},{"press":"Escape"},{"expect":"role:button:Claude · Default usage","text":"17%"},{"click":"role:button:Claude · Default usage"},{"expect":"role:dialog:Claude · Default","text":"0%"},{"expect":"role:dialog:Claude · Default","text":"17%"},{"shot":"usage-after-reset"}]'
yv drive 'session:{{sid_echo}}' --viewport mobile --steps '[{"click":"role:button:Codex · Default usage"},{"expect":"role:dialog:Codex · Default","text":"12%"},{"eval":"(() => { const real=Date.now; Date.now=() => real()+3*3600*1000; return true; })()","equals":true},{"wait":31000},{"expect":"role:dialog:Codex · Default","text":"0%"},{"expect":"role:dialog:Codex · Default","text":"34%"},{"press":"Escape"},{"expect":"role:button:Claude · Default usage","text":"17%"},{"shot":"usage-after-reset"}]'
```

### claude-usage-after-restart

Viewports: both
A restart preserves Claude usage without spending a new turn.

```sh
yv iso restart
yv drive 'new' --viewport desktop --steps '[{"click":"role:button:Claude · Default usage"},{"expect":"role:dialog:Claude · Default","text":"47%"},{"expect":"css:.usage-card-reset","text":"Full reset"},{"shot":"usage-after-restart"}]'
yv drive 'new' --viewport mobile --steps '[{"click":"role:button:Claude · Default usage"},{"expect":"role:dialog:Claude · Default","text":"47%"},{"shot":"usage-after-restart"}]'
```

### strip-names-every-account

Viewports: both
Every account has its own chip, including Default and an added account reported without a turn.
The added account is logged in first (the fake Claude's `good-code`): an
account that needs sign-in shows **Sign in** on its chip, not a percent.

```sh
yv api '{"op":"account.add","engine":"claude","name":"TEST-Work"}' --wait '{"op":"accounts","accounts":[{"name":"TEST-Work"}]}' --save work_acct='accounts[name=TEST-Work].id'
yv api '{"op":"login.start","engine":"claude","account":"{{work_acct}}"}' --wait '{"op":"login"}'
yv api '{"op":"login.code","engine":"claude","account":"{{work_acct}}","code":"good-code"}' --wait '{"op":"engines","accounts":{"{{work_acct}}":{"loggedIn":true}}}' --timeout 20000
yv drive 'new' --viewport desktop --steps '[{"expect":"role:button:Claude · Default usage","count":1},{"expect":"role:button:Claude · TEST-Work usage","count":1},{"expect":"role:button:Claude · TEST-Work usage","text":"91%"},{"expect":"role:button:Claude · Default usage","text":"47%"},{"click":"role:button:Claude · TEST-Work usage"},{"expect":"role:dialog:Claude · TEST-Work","text":"40%"},{"shot":"usage-accounts"}]'
yv drive 'new' --viewport mobile --steps '[{"expect":"role:button:Claude · Default usage","count":1},{"expect":"role:button:Claude · TEST-Work usage","count":1},{"expect":"role:button:Claude · TEST-Work usage","text":"91%"},{"expect":"role:button:Claude · Default usage","text":"47%"},{"shot":"usage-accounts"}]'
```

### picker-names-the-account

Viewports: desktop
The account chip shows which login is picked separately from the model; choosing another updates that chip.

```sh
yv drive 'new' --viewport desktop --steps '[{"click":"css:.account-trigger"},{"expect":{"role":"menuitemradio","name":"Claude · Default"}},{"click":{"role":"menuitemradio","name":"Claude · TEST-Work"}},{"expect":"role:button:Account: Claude, TEST-Work"},{"click":"role:button:Model Opus 5.5"},{"expect":"css:.picker-accounts","count":0},{"press":"Escape"},{"click":"css:.account-trigger"},{"click":{"role":"menuitemradio","name":"Claude · Default"}},{"expect":"role:button:Account: Claude, Default"},{"shot":"account-identity"}]'
yv api '{"op":"account.remove","id":"{{work_acct}}"}' --wait '{"op":"accounts"}'
```

### subscriptions-note-names-every-silent-engine

Viewports: both
The note under the meters names Gemini. Grok reports a credit allowance and
OpenCode Go reports subscription limits.

```sh
yv drive 'subscriptions' --steps '[{"expect":"role:heading:Subscriptions"},{"expect":"css:.subscription-note","text":"Gemini doesn\u0027t report subscription limits."},{"shot":"subscriptions-note"}]'
```

### every-window-reset-at-a-glance

Viewports: both
Every limit window of every engine and account says when it resets: each
card row ends with its reset time (a time today, else a date; the full
"Resets <time> · in …" on hover), the chip's tooltip lists every window with
its reset. Codex's card has its 5-hour, its week, its second limit (the
fake's TEST-Spark week) and its free "Full reset" credits with when to use
them; Grok's has its weekly credits. Subscriptions gives every reset as a
time and a countdown, and names the engines that report nothing.

```sh
yv drive 'new' --viewport desktop --steps '[{"expect":"css:.usage-chip[title*=\u00275-hour: 47%\u0027]"},{"click":"role:button:Codex · Default usage"},{"expect":"role:dialog:Codex · Default","text":"5-hour"},{"expect":"role:dialog:Codex · Default","text":"Week · TEST-Spark"},{"expect":"css:.usage-reset","count":3},{"expect":"css:.usage-card-reset","text":"Full reset ×2"},{"expect":"css:.usage-card-reset","text":"use by"},{"shot":"usage-resets"},{"press":"Escape"},{"click":"role:button:Grok · Default usage"},{"expect":"role:dialog:Grok · Default","text":"23%"},{"expect":"css:.usage-reset","count":1},{"press":"Escape"},{"goto":"subscriptions"},{"expect":"role:region:Claude · Default","text":"· in 1 h"},{"expect":"role:region:Claude · Default","text":"1 full reset · 2 Fable resets available"},{"expect":"role:region:Codex · Default","text":"2 full resets available"},{"expect":"role:region:Grok · Default","text":"23% used"},{"expect":{"css":".subscription-row","hasText":"Grok · Default"},"text":"Resets "},{"shot":"subscriptions-resets"}]'
yv drive 'new' --viewport mobile --steps '[{"click":"role:button:Codex · Default usage"},{"expect":"role:dialog:Codex · Default","text":"Week · TEST-Spark"},{"expect":"css:.usage-card-reset","text":"Full reset ×2"},{"eval":"document.documentElement.scrollWidth <= document.documentElement.clientWidth","equals":true},{"shot":"usage-resets"}]'
yv drive 'subscriptions' --viewport mobile --steps '[{"expect":"role:region:Claude · Default","text":"· in 1 h"},{"expect":"role:region:Codex · Default","text":"2 full resets available"},{"expect":"role:region:Grok · Default","text":"23% used"},{"expect":{"css":".subscription-row","hasText":"Grok · Default"},"text":"Resets "},{"eval":"document.documentElement.scrollWidth <= document.documentElement.clientWidth","equals":true},{"shot":"subscriptions-resets"}]'
```

### sign-in-from-usage-while-on-hosts

Viewports: both
Sign in on a signed-out account's card opens Engine logins,
also when Hosts is already open on another tab. Before the fix, the URL
changed to `tab=engines` but the page stayed on Sessions, so Sign in looked
dead.

```sh
yv api '{"op":"account.add","engine":"claude","name":"TEST-Away"}' --wait '{"op":"accounts","accounts":[{"name":"TEST-Away"}]}' --save away_acct='accounts[name=TEST-Away].id'
yv drive hosts --viewport desktop --steps '[{"expect":"css:[role=tab][aria-selected=true]","text":"Sessions"},{"expect":"role:button:Claude · TEST-Away usage","text":"Sign in"},{"click":"role:button:Claude · TEST-Away usage"},{"expect":"role:dialog:Claude · TEST-Away","text":"Sign in to see usage"},{"click":{"role":"button","name":"Sign in","exact":true}},{"expect":"css:[role=tab][aria-selected=true]","text":"Engine logins"},{"expect":{"css":".account-row","hasText":"TEST-Away"},"text":"not logged in"},{"shot":"signed-out-account"}]'
yv drive hosts --viewport mobile --steps '[{"expect":"css:[role=tab][aria-selected=true]","text":"Sessions"},{"click":"role:button:Claude · TEST-Away usage"},{"click":{"role":"button","name":"Sign in","exact":true}},{"expect":"css:[role=tab][aria-selected=true]","text":"Engine logins"},{"expect":"css:.host-inspector-heading","inViewport":true},{"expect":{"css":".account-row","hasText":"TEST-Away"},"text":"not logged in"},{"shot":"signed-out-account"}]'
yv api '{"op":"account.remove","id":"{{away_acct}}"}' --wait '{"op":"accounts"}'
```

### use-a-claude-reset

Viewports: both
**Use** on a reset asks first, inline in the card: what it refills ("5-hour
47% → 0 · Week 17% → 0") and which one it spends. **Use reset** spends it
(`usage.reset`, the sidecar's `reset <id>`), the card says "Reset used ·
limits refilled", the windows it refilled read 0% and the kind is gone from
the list (one fewer on the chip). Cancel spends nothing. The desktop run
spends the full reset, the phone run a Fable one.

```sh
yv drive 'new' --viewport desktop --steps '[{"click":"role:button:Claude · Default usage"},{"click":"role:button:Use full reset"},{"expect":"role:group:Use a full reset","text":"5-hour 47% → 0 · Week 17% → 0"},{"click":"role:button:Cancel"},{"expect":"role:group:Use a full reset","count":0},{"click":"role:button:Use full reset"},{"shot":"confirm"},{"click":"role:button:Use reset"},{"expect":"role:status","text":"Reset used · limits refilled"},{"expect":"role:dialog:Claude · Default","text":"0%"},{"expect":"role:button:Use full reset","count":0},{"expect":"css:.usage-card-foot","text":"2 used"},{"expect":"role:button:Claude · Default usage","text":"↻ 2"},{"shot":"reset-used"}]'
yv drive 'new' --viewport mobile --steps '[{"click":"role:button:Claude · Default usage"},{"click":"role:button:Use Fable reset"},{"expect":"role:group:Use a Fable reset","text":"5-hour"},{"shot":"confirm"},{"click":"role:button:Use reset"},{"expect":"role:status","text":"Reset used · limits refilled"},{"expect":"css:.usage-card-reset","text":"Fable reset"},{"expect":"css:.usage-card-foot","text":"3 used"},{"shot":"reset-used"}]'
grep -q 'reset free_reset_oct_2026' "$(v fake)/sidecar.log"
```

### use-a-codex-reset

Viewports: both
Codex's free "Full reset" credits are spent the same way
(`account/rateLimitResetCredit/consume`, the credit that expires first):
both windows of its main limit read 0% and one credit fewer is left.

```sh
yv drive 'new' --viewport desktop --steps '[{"click":"role:button:Codex · Default usage"},{"click":"role:button:Use full reset"},{"expect":"role:group:Use a full reset","text":"5-hour 12% → 0 · Week 34% → 0"},{"click":"role:button:Use reset"},{"expect":"role:status","text":"Reset used · limits refilled"},{"expect":"css:.usage-card-reset","text":"Full reset"},{"expect":"role:button:Codex · Default usage","text":"↻ 1"},{"shot":"codex-reset-used"}]'
yv drive 'new' --viewport mobile --steps '[{"click":"role:button:Codex · Default usage"},{"click":"role:button:Use full reset"},{"click":"role:button:Use reset"},{"expect":"role:status","text":"Reset used · limits refilled"},{"expect":"css:.usage-card-reset","count":0},{"shot":"codex-reset-used"}]'
grep -q 'reset RateLimitResetCredit_fake1' "$(v fake)/codex.log"
```

### claude-resumes-after-the-five-hour-limit

Viewports: both
The interrupted conversation shows the five-hour reset time. Crew continues
that conversation when the reset arrives, unless the user cancels.

```sh
export YV_ISO=map-usage-quota-test
trap 'yv iso down' EXIT
yv iso up --env "YARD_SIDECAR=$PWD/crates/yardd/tests/fixtures/claude-quota"
yv iso seed --profile empty
for vp in desktop mobile; do
  text="TEST-finish the checklist $vp [limit-delay=9000]"
  yv api "$(jq -nc --arg text "$text" '{op:"session.create",engine:"claude",model:"claude-haiku-5-5",effort:"low",cwd:"{{plain}}",text:$text}')" --wait '{"op":"created"}' --save quota_chat=sessionId
  yv drive 'session:{{quota_chat}}' --viewport "$vp" --out ".verify/claude-quota-$vp" --steps '[
    {"expect":"css:.thread","text":"This session resumes at"},
    {"expect":{"role":"button","name":"Cancel resume","exact":true}},
    {"shot":"waiting"},
    {"expect":"css:.thread","text":"Resuming this session.","timeout":14000},
    {"expect":"css:.thread","text":"TEST-automatic continuation"},
    {"expect":{"role":"button","name":"Cancel resume","exact":true},"count":0},
    {"shot":"resumed"}]'
done
yv api '{"op":"session.create","engine":"claude","model":"claude-haiku-5-5","effort":"low","cwd":"{{plain}}","text":"TEST-cancel resume [limit-delay=25000]"}' --wait '{"op":"created"}' --save cancel_chat=sessionId
yv drive 'session:{{cancel_chat}}' --viewport desktop --out .verify/claude-quota-cancel --steps '[{"expect":{"role":"button","name":"Cancel resume","exact":true}},{"wait":400},{"click":{"role":"button","name":"Cancel resume","exact":true}},{"expect":{"role":"button","name":"Cancel resume","exact":true},"count":0},{"shot":"cancelled"}]'
```

## Gotchas

- Claude's resets are read from the claude.ai usage endpoint with the account's own login (Keychain on macOS, `.credentials.json` elsewhere) and only for Claude Code's terminal User-Agent (`claude-cli/<v> (external, cli)`); any other answers "ineligible: surface". The endpoint is rate limited (429 after a burst of probes), so yardd reads the resets at most every 30 minutes per account, plus on Refresh, a new login and right after a reset. Not read through a real Mac Keychain yet: only the Linux file path was exercised against a real account.
- Grok's allowance comes from its agent's `_x.ai/billing` (no turn), read at
  start, every 10 minutes, after a sign-in and after each Grok turn. The
  fake answers in the field names of grok 1.0.77's BillingConfig; the real
  answer's nesting was not seen (no signed-in Grok account on the dev box), so
  yardd parses it loosely and shows nothing without `creditUsagePercent`.
- The 5-hour and week limits come from the engines (Claude's `rate_limit_event` during a turn and its usage report, read without a turn at start, every 10 minutes and when an account is added or logs in; Codex's `account/rateLimits`). A yardd started with `YARD_CLAUDE_USAGE_EVERY_MS=0` (the daemon tests) shows no Claude meters until a session has run (later restarts keep the last ones, from `usage.json`).
- Antigravity's windows come from `agy usage --json` (Default's sign-in only; see docs/ARCHITECTURE.md). The scripted `agy` does not answer `usage` (teaching it is a change to the fakes, which a person merges), so no recipe here covers its meters yet: under the fakes its chip shows "–" and its card "No limits reported yet." Checked instead on an isolated yardd with `yv iso up --engines real --scripted-claude` and the real agy 1.5.28, which reads the quota without a turn.
