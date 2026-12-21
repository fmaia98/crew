# Notifications

Switchyard's daemon (`yardd`) owns notification generation, formatting,
presence-aware desktop↔mobile routing, inline action execution, and
cross-device dismissal.

- **Single-device routing:** Focused sessions suppress notifications
  everywhere. Sessions worked on from mobile route to mobile; desktop sessions
  route to the active desktop window (preferring the native Mac app over
  browser tabs) and hand off pending blocking approvals to iPhone (APNs) once
  desktop goes idle or disconnects.
- **Rich banners & inline actions:** Approvals carry the exact command/edit
  with Allow once / Allow for session / Deny; questions, agent `notify_owner`,
  and finished/failed turns carry inline Reply / Retry; Slack access approvals
  carry Approve / Deny. Acting or opening the session on any device dismisses
  the notification everywhere (`notify.dismiss` + silent APNs clear).
- **Settings:** On `#/settings`, a per-device **Notifications** switch turns OS
  banners on/off (`localStorage` `yard.notifications`), while idle delay,
  category toggles, and APNs status sync with `yardd`.

The headless browser cannot show an OS notification, so recipes replace
`window.Notification` with a recorder (`window.__n`) and stub `document.hasFocus`.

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

### notifications-switch
On the Settings page the switch turns on and off again, and the choice is kept
in the browser. The sidebar has no switch any more.

```sh
yv drive settings --viewport desktop --steps '[{"eval":"(()=>{window.__n=[];window.Notification=class{constructor(t,o){this.title=t;this.o=o||{};window.__n.push(this)}close(){}};window.Notification.permission=\"granted\";window.Notification.requestPermission=()=>Promise.resolve(\"granted\");return 1})()"},{"expect":"role:heading:Settings"},{"expect":{"css":".sidebar [role=switch]"},"count":0},{"click":"role:switch:Notifications"},{"eval":"localStorage.getItem(\"yard.notifications\")||\"off\"","equals":"on"},{"click":"role:switch:Notifications"},{"eval":"localStorage.getItem(\"yard.notifications\")||\"off\"","equals":"off"}]'
yv drive settings --viewport mobile --steps '[{"eval":"(()=>{window.__n=[];window.Notification=class{constructor(t,o){this.title=t;this.o=o||{};window.__n.push(this)}close(){}};window.Notification.permission=\"granted\";window.Notification.requestPermission=()=>Promise.resolve(\"granted\");return 1})()"},{"expect":{"css":".sidebar [role=switch]"},"count":0},{"click":"role:switch:Notifications"},{"eval":"localStorage.getItem(\"yard.notifications\")||\"off\"","equals":"on"},{"click":"role:switch:Notifications"},{"eval":"localStorage.getItem(\"yard.notifications\")||\"off\"","equals":"off"}]'
```

### notifications-permission-denied
When the browser refuses permission the switch stays off and says why.

```sh
yv drive settings --viewport desktop --steps '[{"eval":"(()=>{window.__n=[];window.Notification=class{constructor(t,o){this.title=t;this.o=o||{};window.__n.push(this)}close(){}};window.Notification.permission=\"default\";window.Notification.requestPermission=()=>Promise.resolve(\"denied\");return 1})()"},{"click":"role:switch:Notifications"},{"wait":300},{"eval":"localStorage.getItem(\"yard.notifications\")||\"off\"","equals":"off"},{"expect":"css:.notify-hint","text":"blocked"}]'
yv drive settings --viewport mobile --steps '[{"eval":"(()=>{window.__n=[];window.Notification=class{constructor(t,o){this.title=t;this.o=o||{};window.__n.push(this)}close(){}};window.Notification.permission=\"default\";window.Notification.requestPermission=()=>Promise.resolve(\"denied\");return 1})()"},{"click":"role:switch:Notifications"},{"wait":300},{"eval":"localStorage.getItem(\"yard.notifications\")||\"off\"","equals":"off"},{"expect":"css:.notify-hint","text":"blocked"}]'
```

### notifications-permission-revoked
Turned on earlier, then the browser's permission was revoked (site settings):
after a reload the switch is off and says why, instead of showing On while no
notification can appear. Headless Chromium reports `denied` on its own.

```sh
yv drive settings --viewport desktop --steps '[{"eval":"(()=>{localStorage.setItem(\"yard.notifications\",\"on\");return 1})()"},{"reload":true},{"expect":"role:heading:Settings"},{"eval":"Notification.permission","equals":"denied"},{"expect":"role:switch:Notifications"},{"eval":"document.querySelector(\"[role=switch][aria-label=Notifications]\").getAttribute(\"aria-checked\")","equals":"false"},{"expect":"css:.notify-hint","text":"blocked"},{"shot":"revoked"}]'
yv drive settings --viewport mobile --steps '[{"eval":"(()=>{localStorage.setItem(\"yard.notifications\",\"on\");return 1})()"},{"reload":true},{"expect":"role:heading:Settings"},{"eval":"Notification.permission","equals":"denied"},{"expect":"role:switch:Notifications"},{"eval":"document.querySelector(\"[role=switch][aria-label=Notifications]\").getAttribute(\"aria-checked\")","equals":"false"},{"expect":"css:.notify-hint","text":"blocked"},{"shot":"revoked"}]'
```

### notifications-from-sessions
Viewports: desktop
A focused window on the session that is working says nothing. Once the window
loses focus, a quick turn says nothing while `minTurnSecs` is 60; an approval
request (with what it wants to run, auto-dismissed once allowed), a completed
turn (once `minTurnSecs` is lowered to 0) and a failure (with the error) each
notify, named after the session; clicking a notification opens that session.

```sh
yv api '{"op":"session.create","engine":"codex","model":"fake-fast","effort":"low","cwd":"{{repo}}","worktree":true,"permission":"ask","text":"TEST-start"}' --wait '{"op":"created"}' --save note_d=sessionId
yv drive 'session:{{note_d}}' --viewport desktop --steps '[{"eval":"(()=>{window.__n=[];window.Notification=class{constructor(t,o){this.title=t;this.o=o||{};this.closed=false;window.__n.push(this)}close(){this.closed=true}};window.Notification.permission=\"granted\";window.Notification.requestPermission=()=>Promise.resolve(\"granted\");return 1})()"},{"click":"role:button:Settings"},{"click":"role:switch:Notifications"},{"eval":"localStorage.getItem(\"yard.notifications\")||\"off\"","equals":"on"},{"eval":"(history.back(),1)"},{"expect":"label:Message"},{"eval":"document.hasFocus=()=>true;window.dispatchEvent(new Event(\"focus\"));1"},{"wait":200},{"fill":"label:Message","value":"[cmd] TEST-focused"},{"click":"role:button:Send"},{"expect":"role:button:Allow once"},{"click":"role:button:Allow once"},{"expect":"css:.thread","text":"Ran it."},{"wait":800},{"eval":"window.__n.length","equals":0},{"eval":"document.hasFocus=()=>false;window.dispatchEvent(new Event(\"blur\"));1"},{"wait":200},{"fill":"label:Message","value":"TEST-quick"},{"click":"role:button:Send"},{"expect":"css:.thread","text":"TEST-quick"},{"wait":1200},{"eval":"window.__n.length","equals":0},{"fill":"label:Message","value":"[cmd] TEST-away"},{"click":"role:button:Send"},{"expect":"role:button:Allow once"},{"wait":800},{"eval":"window.__n.length","equals":1},{"click":"role:button:Allow once"},{"wait":1200},{"eval":"window.__n[0].closed","equals":true},{"fill":"label:Message","value":"[fail] TEST-away"},{"click":"role:button:Send"},{"wait":1500},{"eval":"(()=>{const got=window.__n.map((n)=>n.title+\": \"+n.o.body).join(\"|\");return new RegExp(\"^TEST-start: Needs approval.*echo approved.*\\\\|TEST-start: Failed after \\\\d+s \\u00b7 fake failure: the model is unavailable$\").test(got)||got})()","equals":true},{"click":"role:button:New session"},{"eval":"window.__n[0].onclick()"},{"expect":"css:.thread","text":"TEST-focused"}]'
```

### notifications-from-sessions-mobile
Viewports: mobile
The same at 390 px, where Settings and New session are in the sidebar drawer.

```sh
yv api '{"op":"session.create","engine":"codex","model":"fake-fast","effort":"low","cwd":"{{repo}}","worktree":true,"permission":"ask","text":"TEST-start"}' --wait '{"op":"created"}' --save note_m=sessionId
yv drive 'session:{{note_m}}' --viewport mobile --steps '[{"eval":"(()=>{window.__n=[];window.Notification=class{constructor(t,o){this.title=t;this.o=o||{};this.closed=false;window.__n.push(this)}close(){this.closed=true}};window.Notification.permission=\"granted\";window.Notification.requestPermission=()=>Promise.resolve(\"granted\");return 1})()"},{"click":"role:button:Open sessions"},{"click":"role:button:Settings"},{"click":"role:switch:Notifications"},{"eval":"localStorage.getItem(\"yard.notifications\")||\"off\"","equals":"on"},{"eval":"(history.back(),1)"},{"expect":"label:Message"},{"eval":"document.hasFocus=()=>true;window.dispatchEvent(new Event(\"focus\"));1"},{"wait":200},{"fill":"label:Message","value":"[cmd] TEST-focused"},{"click":"role:button:Send"},{"expect":"role:button:Allow once"},{"click":"role:button:Allow once"},{"expect":"css:.thread","text":"Ran it."},{"wait":800},{"eval":"window.__n.length","equals":0},{"eval":"document.hasFocus=()=>false;window.dispatchEvent(new Event(\"blur\"));1"},{"wait":200},{"fill":"label:Message","value":"TEST-quick"},{"click":"role:button:Send"},{"expect":"css:.thread","text":"TEST-quick"},{"wait":1200},{"eval":"window.__n.length","equals":0},{"fill":"label:Message","value":"[cmd] TEST-away"},{"click":"role:button:Send"},{"expect":"role:button:Allow once"},{"wait":800},{"eval":"window.__n.length","equals":1},{"click":"role:button:Allow once"},{"wait":1200},{"eval":"window.__n[0].closed","equals":true},{"fill":"label:Message","value":"[fail] TEST-away"},{"click":"role:button:Send"},{"wait":1500},{"eval":"(()=>{const got=window.__n.map((n)=>n.title+\": \"+n.o.body).join(\"|\");return new RegExp(\"^TEST-start: Needs approval.*echo approved.*\\\\|TEST-start: Failed after \\\\d+s \\u00b7 fake failure: the model is unavailable$\").test(got)||got})()","equals":true},{"click":"role:button:Open sessions"},{"click":"role:button:New session"},{"eval":"window.__n[0].onclick()"},{"expect":"css:.thread","text":"TEST-focused"}]'
```

### notifications-notify-op
Viewports: desktop
A `notify` op sent while the window is open shows one notification.

```sh
(sleep 5; yv api '{"op":"notify","title":"TEST-Loop failed","body":"TEST-patrol did not start"}') &
yv drive settings --viewport desktop --steps '[{"eval":"(()=>{window.__n=[];window.Notification=class{constructor(t,o){this.title=t;this.o=o||{};window.__n.push(this)}close(){}};window.Notification.permission=\"granted\";window.Notification.requestPermission=()=>Promise.resolve(\"granted\");return 1})()"},{"click":"role:switch:Notifications"},{"eval":"document.hasFocus=()=>true"},{"wait":9000},{"eval":"window.__n.map((n)=>n.title+\": \"+n.o.body)","equals":["TEST-Loop failed: TEST-patrol did not start"]}]'
wait
```

## Gotchas
- The recorder stands in for the browser's permission prompt and the OS: the
  real prompt and the real banner are not exercised here.
