# Pressure

When the host is overloaded (CPU at least 95% busy, or free memory
under `YARD_MIN_FREE_GB`: the same rule that holds the queue) yardd records
an episode. Swap at least 90% full is noted beside low memory and is never
an overload by itself. The episode keeps its peaks and the top sessions and
stray processes at its worst sample. Nothing is shown over a page: an
overloaded host is told on its System tab, where the episode going on is
listed with its peaks and top use, each session linking to its conversation.
A running turn quiet for 5 minutes meanwhile gets a note in its thread. Closed
episodes are listed there too. Nothing is stopped automatically.

The isolated daemon reads its CPU, load, swap and per-session or per-process use
from its readings file (var `readings`, see `pressure::Injected`); these
recipes write it. Calm for 1 s closes an episode here (60 s for real) and 2 s
of quiet counts as stalled (5 minutes for real).

## Setup

```sh
yv iso up --env YARD_TEST_PRESSURE_CALM_SECS=1,YARD_TEST_STALL_SECS=2
yv iso seed
yv api '{"op":"session.create","engine":"codex","model":"fake-fast","effort":"low","cwd":"{{repo}}","text":"[slow] TEST-busy build"}' --wait '{"op":"event","event":{"type":"assistant_delta"}}' --save busy=sessionId
```

## Cleanup

```sh
kill "$(v stray)" 2>/dev/null || true
# A recipe that fails stops before its own teardown.
yv iso down --name map-pressure-remote
yv iso down
```

## Recipes

### quiet-when-calm

Viewports: both
Nothing over the page while the host has room, even with a turn running: no
banner, no note, and no episode on the System tab.

```sh
yv drive 'session:{{sid_echo}}' --steps '[{"expect":"css:.thread","text":"Echo:"},{"wait":3500},{"expect":"css:.pressure-banner","count":0},{"expect":"css:.stall-note","count":0},{"shot":"calm"}]'
yv drive hosts --steps '[{"click":"role:tab:System"},{"expect":"css:.pressure-episode","count":0},{"shot":"calm-system"}]'
```

### full-swap-on-a-calm-host

Viewports: both
Linux leaves stale pages in swap long after the pressure is over. Swap full
on a host with a low load and memory to spare (the readings of the owner's
own server on a calm day) is no overload: the host reads Healthy, and nothing
is recorded.

```sh
printf '{"cpu":12,"load":1.3,"swapUsed":4276183040,"swapTotal":4294963200}' > "$(v readings)"
yv drive hosts --steps '[{"click":"role:tab:System"},{"expect":"css:.host-system","text":"4.0 of 4.0 GB used"},{"wait":3500},{"expect":"css:.pressure-banner","count":0},{"expect":"css:.pressure-now","count":0},{"expect":"css:.pressure-episode","count":0},{"expect":"css:.host-system","text":"Healthy"},{"shot":"swap-full-calm"}]'
test ! -e "$(v data)/pressure.json"
printf '{"cpu":0,"load":0,"swapUsed":0,"swapTotal":0}' > "$(v readings)"
```

### overload-is-told-on-the-system-tab

Viewports: both
CPU at 99% on the host: nothing stands over the page, and the System tab says so
— the episode going on, its peak, the session using the most CPU and a link to
its conversation.

```sh
printf '{"cpu":99,"load":140,"swapUsed":0,"swapTotal":0,"sessions":{"%s":{"cpu":800,"mem":9663676416}}}' "$(v busy)" > "$(v readings)"
yv drive 'session:{{sid_echo}}' --steps '[{"expect":"css:.pressure-banner","count":0},{"shot":"no-banner"}]'
yv drive hosts --steps '[{"click":"role:tab:System"},{"expect":{"css":".pressure-episode"},"text":"Now"},{"expect":{"css":".pressure-tops","hasText":"8.0 cores, 9.0 GB"}},{"expect":{"css":".pressure-session","hasText":"[slow] TEST-busy build"}},{"eval":"(() => { document.querySelector(\".pressure-history\").scrollIntoView({ block: \"start\" }); return true; })()","equals":true},{"shot":"system-tab"},{"click":{"css":".pressure-session","hasText":"[slow] TEST-busy build"}},{"expect":"css:.thread","text":"[slow] TEST-busy build"}]'
```

### stop-from-the-sessions-own-thread

Viewports: desktop
While the host stays overloaded, the session's own Stop works from its thread
(the way in is the System tab's link): the turn ends, the Stop goes, and no
page carries a banner.

```sh
# Whatever the setup's turn is doing, this recipe needs its own.
yv api '{"op":"session.interrupt","sessionId":"{{busy}}"}' >/dev/null 2>&1 || true
yv api '{"op":"session.send","sessionId":"{{busy}}","text":"[slow] TEST-stop me under pressure"}' --wait '{"op":"event","sessionId":"{{busy}}","event":{"type":"assistant_delta"}}'
yv drive hosts --viewport desktop --steps '[{"expect":"css:.pressure-banner","count":0},{"click":"role:tab:System"},{"click":{"css":".pressure-session","hasText":"[slow] TEST-busy build"}},{"expect":"role:button:Stop"},{"click":"role:button:Stop"},{"expect":"role:button:Stop","count":0}]'
yv state --expect '{"sessions":[{"id":"{{busy}}","status":"idle"}]}'
```

### stalled-turn-note

Viewports: both
The running turn has said nothing since its first words while the host is
overloaded: its thread says why, below the turn, and the turn keeps running.

```sh
printf '{"cpu":99,"load":140,"swapUsed":0,"swapTotal":0,"sessions":{"%s":{"cpu":800,"mem":9663676416}}}' "$(v busy)" > "$(v readings)"
# Whatever the setup's turn is doing, this recipe needs its own.
yv api '{"op":"session.interrupt","sessionId":"{{busy}}"}' >/dev/null 2>&1 || true
yv api '{"op":"session.send","sessionId":"{{busy}}","text":"[slow] TEST-quiet under pressure"}' --wait '{"op":"event","sessionId":"{{busy}}","event":{"type":"assistant_delta"}}'
yv drive 'session:{{busy}}' --steps '[{"wait":2500},{"expect":"css:.stall-note","text":"the host is overloaded"},{"expect":"css:.stall-note","text":"CPU 99% busy"},{"shot":"stalled"},{"click":"role:button:See Hosts"},{"expect":"role:tab:System","text":"System"}]'
yv state --expect '{"sessions":[{"id":"{{busy}}","status":"running"}]}'
```

### history-on-the-system-tab

Viewports: both
Calm again: the episode is listed on the System tab with its peaks and top use,
the session linking to its conversation, and nothing stands over a page.

```sh
printf '{"cpu":0,"load":0,"swapUsed":0,"swapTotal":0}' > "$(v readings)"
yv drive hosts --steps '[{"click":"role:tab:System"},{"expect":{"css":".pressure-episode","hasText":"CPU 99% busy"}},{"expect":"css:.pressure-now","count":0},{"expect":"css:.pressure-banner","count":0},{"expect":{"css":".pressure-tops","hasText":"8.0 cores, 9.0 GB"}},{"eval":"(() => { document.querySelector(\".pressure-history\").scrollIntoView({ block: \"start\" }); return true; })()","equals":true},{"shot":"history"},{"click":{"css":".pressure-session","hasText":"[slow] TEST-busy build"}},{"expect":"css:.thread","text":"[slow] TEST-busy build"}]'
```

### a-stray-process-is-named

Viewports: both
The worst user belongs to no session (here a `sleep` the recipe started):
nothing stands over a page, and the System tab lists it with its pid as not a
session, with no link (there is no conversation to open).

```sh
sleep 600 >/dev/null 2>&1 &
yv var set stray "$!"
printf '{"cpu":99,"load":140,"swapUsed":0,"swapTotal":0,"procs":{"%s":{"cpu":2400,"mem":4294967296}}}' "$(v stray)" > "$(v readings)"
yv drive hosts --steps '[{"expect":"css:.pressure-banner","count":0},{"click":"role:tab:System"},{"expect":{"css":".pressure-episode","hasText":"Now"},"text":"not a session"},{"expect":{"css":".pressure-episode"},"text":"sleep"},{"expect":{"css":".pressure-episode .pressure-session","hasText":"sleep"},"count":0},{"eval":"(() => { document.querySelector(\".pressure-history\").scrollIntoView({ block: \"start\" }); return true; })()","equals":true},{"shot":"stray"}]'
printf '{"cpu":0,"load":0,"swapUsed":0,"swapTotal":0}' > "$(v readings)"
```

### a-remote-hosts-own-episodes

Viewports: both
Each yardd records its own. A remote host overloaded: nothing stands over the
hub's pages, and that host's System tab lists the episode with the session
linking to its conversation through the hub.

```sh
yv var set remote_port "$(yv iso up --name map-pressure-remote --host-name TEST-remote --env YARD_TEST_PRESSURE_CALM_SECS=1 | jq -r .iso.port)"
yv var set remote_readings "$(yv var get readings --iso map-pressure-remote | jq -er .value)"
yv var set remote_work "$(yv var get work --iso map-pressure-remote | jq -er .value)"
yv api '{"op":"host.add","name":"TEST-remote","kind":"direct","url":"ws://127.0.0.1:{{remote_port}}/ws"}' --wait '{"op":"hosts","hosts":[{"name":"TEST-remote","status":"connected"}]}' --save remote_id='hosts[name=TEST-remote].id'
yv api '{"op":"session.create","host":"{{remote_id}}","engine":"codex","model":"fake-fast","effort":"low","cwd":"{{remote_work}}","text":"[slow] TEST-remote hog"}' --wait '{"op":"created"}' --save rsid=sessionId
printf '{"cpu":99,"load":99,"swapUsed":0,"swapTotal":0,"sessions":{"%s":{"cpu":600,"mem":5368709120}}}' "$(v rsid | sed 's/.*~//')" > "$(v remote_readings)"
yv drive 'session:{{sid_echo}}' --steps '[{"expect":"css:.pressure-banner","count":0},{"shot":"no-banner"}]'
yv drive hosts --steps '[{"expect":"css:.pressure-banner","count":0},{"click":"role:button:Select TEST-remote"},{"click":"role:tab:System"},{"expect":{"css":".pressure-episode","hasText":"Now"},"text":"[slow] TEST-remote hog"},{"eval":"(() => { document.querySelector(\".pressure-history\").scrollIntoView({ block: \"start\" }); return true; })()","equals":true},{"shot":"remote"},{"click":{"css":".pressure-session","hasText":"[slow] TEST-remote hog"}},{"expect":"css:.thread","text":"[slow] TEST-remote hog"}]'
printf '{"cpu":0,"load":0,"swapUsed":0,"swapTotal":0}' > "$(v remote_readings)"
yv api '{"op":"host.remove","hostId":"{{remote_id}}"}' --wait '{"op":"hosts"}'
yv iso down --name map-pressure-remote
```

## Gotchas

- An overload is not announced over a page: the System tab is where it is
  said, with each session linking to its conversation. A session is stopped
  with its own Stop (`session.interrupt`) in its header; memory held by an
  idle session's processes is stopped from its Processes tab.
- `stop-from-the-sessions-own-thread` and `stalled-turn-note` stop whatever
  the setup's turn is doing (`session.interrupt`) and start their own `[slow]`
  turn: the setup's may have ended by then, and a note or a Stop needs one
  running.
