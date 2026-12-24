# Voice

The composer takes speech. **Dictation**: the microphone button next to the
paperclip (on the new-session page and in a session's reply box) starts
listening; words appear in the box as they are recognized, interim ones
included; pressing it again (it is a Stop button while listening, labelled
"Stop dictation") or Escape stops, and the text stays in the box to edit.
Dictation goes after what is already typed. **Voice mode** (the waveform
button next to it, on the new-session page and in a session's reply box): says "Voice mode on.",
listens, sends after 1.5 s of silence, reads the turn's last answer aloud
(Markdown stripped, code blocks and tables named, not read), then listens
again. An approval is announced ("Needs your approval: ...") and never
answered by voice: the mic stays off until it is decided on screen, then the
turn's answer is read. Talking over an answer stops it and starts the next
message; an echo of the answer through the speakers does not; "stop" said over
it only stops it. The bar over the text says what voice mode is doing, with
Stop (while reading) and Turn off. Escape stops dictation, then the reading,
then voice mode. A browser without speech recognition shows the microphone
greyed out (`aria-disabled`) with the reason in its tooltip and, when pressed,
under the box; voice mode stays visible with `aria-disabled` and explains the same limitation. A blocked microphone says so under
the box and leaves both off.

**Where the words come from.** When the host (or another connected host) has
speech to text (`voice.status` says `available`: whisper.cpp from
`scripts/install-whisper.sh`), the page records the microphone itself and
sends each stretch of speech to it (`voice.transcribe`), cut at a 0.7 s pause
or after 15 s; stretches with no speech are never sent. Words appear when a
stretch comes back, about a second after the pause. That works in the Mac
app's window and in every browser that records. Without such a host the
browser's own recognition (`SpeechRecognition`) is used, as before; the Mac
app's window has none and says so.

**Settings, Voice.** Per host (the host picker opens on the first one that can
transcribe): the **Spoken language** (Detect automatically, English,
Português, Español, …; whisper is told it, English by default) and the
**speech-to-text model**: the whisper.cpp catalogue (Tiny to Large v3 Turbo,
all free and local, with size and a speed hint) and whatever else is in the
models folder. Installed models have Use, the one in use says so, the others
have Download, which fetches it from whisper.cpp's Hugging Face repository
into the host's models folder with a progress bar and makes it the model in
use. English-only (`.en`) models are hidden unless the language is English.
Both choices live in the host's `voice.json` (`YARD_VOICE_LANGUAGE` and
`YARD_WHISPER_MODEL` still win, and the page says so). The **Reading voice**
lists the browser's voices for that language, on-device ones first; it and
the language are kept per browser (`localStorage` `yard.voice.reading`) and
voice mode reads answers with them.

Headless Chromium has no microphone and no voices, so the browser-recognition
recipes below run on an iso without whisper and replace
`SpeechRecognition`/`webkitSpeechRecognition` with a recorder whose results
the steps feed through `window.__say(text, final)` (`window.__recs`, the
instances; `window.__live`, the one listening), and `speechSynthesis` with
one that records what it is asked to say (`window.__said`), counts cancels
(`window.__hush`) and ends each utterance after `window.__speakMs` ms. The
recognition stub is read when the microphone is pressed, so it can be
installed after the page loads.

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

### dictation

In a session's reply box: the mic turns into "Stop dictation", interim and
final words fill the box, Escape stops listening and the text stays unsent.

```sh
yv drive 'session:{{sid_echo}}' --viewport desktop --steps '[{"eval":"(()=>{window.__recs=[];window.__said=[];window.__hush=0;window.__speakMs=300;class R{constructor(){this.results=[];this.running=false;window.__recs.push(this)}start(){this.running=true;window.__live=this}stop(){this.running=false;setTimeout(()=>this.onend&&this.onend(),10)}abort(){this.running=false;setTimeout(()=>this.onend&&this.onend(),0)}}window.__say=(t,f)=>{const r=window.__live;if(!r||!r.running)return \"not listening\";const l=r.results[r.results.length-1];if(l&&!l.isFinal)r.results.pop();const x=[{transcript:t}];x.isFinal=!!f;r.results.push(x);r.onresult&&r.onresult({results:r.results});return \"ok\"};window.SpeechRecognition=R;window.webkitSpeechRecognition=R;window.SpeechSynthesisUtterance=class{constructor(t){this.text=t}};Object.defineProperty(window,\"speechSynthesis\",{configurable:true,value:{speak(u){window.__said.push(u.text);setTimeout(()=>u.onend&&u.onend(),window.__speakMs)},cancel(){window.__hush++}}});return 1})()"},{"click":"role:button:Dictate"},{"expect":"role:button:Stop dictation"},{"eval":"window.__say(\"TEST-fix the flaky\",false)","equals":"ok"},{"wait":200},{"expect":"label:Message","value":"TEST-fix the flaky"},{"eval":"window.__say(\"TEST-fix the flaky test\",true)","equals":"ok"},{"wait":200},{"expect":"label:Message","value":"TEST-fix the flaky test"},{"shot":"dictating"},{"press":"Escape"},{"expect":"role:button:Dictate"},{"expect":"label:Message","value":"TEST-fix the flaky test"},{"eval":"window.__live.running","equals":false}]'
yv drive 'session:{{sid_echo}}' --viewport mobile --steps '[{"eval":"(()=>{window.__recs=[];window.__said=[];window.__hush=0;window.__speakMs=300;class R{constructor(){this.results=[];this.running=false;window.__recs.push(this)}start(){this.running=true;window.__live=this}stop(){this.running=false;setTimeout(()=>this.onend&&this.onend(),10)}abort(){this.running=false;setTimeout(()=>this.onend&&this.onend(),0)}}window.__say=(t,f)=>{const r=window.__live;if(!r||!r.running)return \"not listening\";const l=r.results[r.results.length-1];if(l&&!l.isFinal)r.results.pop();const x=[{transcript:t}];x.isFinal=!!f;r.results.push(x);r.onresult&&r.onresult({results:r.results});return \"ok\"};window.SpeechRecognition=R;window.webkitSpeechRecognition=R;window.SpeechSynthesisUtterance=class{constructor(t){this.text=t}};Object.defineProperty(window,\"speechSynthesis\",{configurable:true,value:{speak(u){window.__said.push(u.text);setTimeout(()=>u.onend&&u.onend(),window.__speakMs)},cancel(){window.__hush++}}});return 1})()"},{"click":"role:button:Dictate"},{"expect":"role:button:Stop dictation"},{"eval":"window.__say(\"TEST-fix the flaky\",false)","equals":"ok"},{"wait":200},{"expect":"label:Message","value":"TEST-fix the flaky"},{"eval":"window.__say(\"TEST-fix the flaky test\",true)","equals":"ok"},{"wait":200},{"expect":"label:Message","value":"TEST-fix the flaky test"},{"shot":"dictating"},{"press":"Escape"},{"expect":"role:button:Dictate"},{"expect":"label:Message","value":"TEST-fix the flaky test"},{"eval":"window.__live.running","equals":false}]'
```

### dictation-new-session

On the new-session page dictation adds to what is typed ("TEST-Please" then
"add a voice test"); Voice mode sits next to it (#290). The Stop dictation
button stops it.

```sh
yv drive 'new' --viewport desktop --steps '[{"eval":"(()=>{window.__recs=[];window.__said=[];window.__hush=0;window.__speakMs=300;class R{constructor(){this.results=[];this.running=false;window.__recs.push(this)}start(){this.running=true;window.__live=this}stop(){this.running=false;setTimeout(()=>this.onend&&this.onend(),10)}abort(){this.running=false;setTimeout(()=>this.onend&&this.onend(),0)}}window.__say=(t,f)=>{const r=window.__live;if(!r||!r.running)return \"not listening\";const l=r.results[r.results.length-1];if(l&&!l.isFinal)r.results.pop();const x=[{transcript:t}];x.isFinal=!!f;r.results.push(x);r.onresult&&r.onresult({results:r.results});return \"ok\"};window.SpeechRecognition=R;window.webkitSpeechRecognition=R;window.SpeechSynthesisUtterance=class{constructor(t){this.text=t}};Object.defineProperty(window,\"speechSynthesis\",{configurable:true,value:{speak(u){window.__said.push(u.text);setTimeout(()=>u.onend&&u.onend(),window.__speakMs)},cancel(){window.__hush++}}});return 1})()"},{"expect":"label:Message"},{"expect":"role:button:Voice mode"},{"fill":"label:Message","value":"TEST-Please"},{"click":"role:button:Dictate"},{"eval":"window.__say(\"add a voice test\",false)","equals":"ok"},{"wait":200},{"expect":"label:Message","value":"TEST-Please add a voice test"},{"shot":"new-dictating"},{"click":"role:button:Stop dictation"},{"expect":"role:button:Dictate"},{"expect":"label:Message","value":"TEST-Please add a voice test"},{"wait":300},{"eval":"window.__live.running","equals":false}]'
yv drive 'new' --viewport mobile --steps '[{"eval":"(()=>{window.__recs=[];window.__said=[];window.__hush=0;window.__speakMs=300;class R{constructor(){this.results=[];this.running=false;window.__recs.push(this)}start(){this.running=true;window.__live=this}stop(){this.running=false;setTimeout(()=>this.onend&&this.onend(),10)}abort(){this.running=false;setTimeout(()=>this.onend&&this.onend(),0)}}window.__say=(t,f)=>{const r=window.__live;if(!r||!r.running)return \"not listening\";const l=r.results[r.results.length-1];if(l&&!l.isFinal)r.results.pop();const x=[{transcript:t}];x.isFinal=!!f;r.results.push(x);r.onresult&&r.onresult({results:r.results});return \"ok\"};window.SpeechRecognition=R;window.webkitSpeechRecognition=R;window.SpeechSynthesisUtterance=class{constructor(t){this.text=t}};Object.defineProperty(window,\"speechSynthesis\",{configurable:true,value:{speak(u){window.__said.push(u.text);setTimeout(()=>u.onend&&u.onend(),window.__speakMs)},cancel(){window.__hush++}}});return 1})()"},{"expect":"label:Message"},{"expect":"role:button:Voice mode"},{"fill":"label:Message","value":"TEST-Please"},{"click":"role:button:Dictate"},{"eval":"window.__say(\"add a voice test\",false)","equals":"ok"},{"wait":200},{"expect":"label:Message","value":"TEST-Please add a voice test"},{"shot":"new-dictating"},{"click":"role:button:Stop dictation"},{"expect":"role:button:Dictate"},{"expect":"label:Message","value":"TEST-Please add a voice test"},{"wait":300},{"eval":"window.__live.running","equals":false}]'
```

### voice-mode-from-new-session

Voice mode started on the new-session page sends the spoken task, opens the
new session and stays on there: it reads the answer ("Echo: TEST-voice new
<viewport>") aloud and listens again. It used to switch off as the session
opened, so nothing was read and the mic stopped.

```sh
for vp in desktop mobile; do
  yv drive new --viewport $vp --steps '[{"eval":"(()=>{window.__recs=[];window.__said=[];window.__hush=0;window.__speakMs=300;class R{constructor(){this.results=[];this.running=false;window.__recs.push(this)}start(){this.running=true;window.__live=this}stop(){this.running=false;setTimeout(()=>this.onend&&this.onend(),10)}abort(){this.running=false;setTimeout(()=>this.onend&&this.onend(),0)}}window.__say=(t,f)=>{const r=window.__live;if(!r||!r.running)return \"not listening\";const l=r.results[r.results.length-1];if(l&&!l.isFinal)r.results.pop();const x=[{transcript:t}];x.isFinal=!!f;r.results.push(x);r.onresult&&r.onresult({results:r.results});return \"ok\"};window.SpeechRecognition=R;window.webkitSpeechRecognition=R;window.SpeechSynthesisUtterance=class{constructor(t){this.text=t}};Object.defineProperty(window,\"speechSynthesis\",{configurable:true,value:{speak(u){window.__said.push(u.text);setTimeout(()=>u.onend&&u.onend(),window.__speakMs)},cancel(){window.__hush++}}});return 1})()"},{"click":"role:button:Voice mode"},{"expect":"css:.voice-bar","text":"Listening"},{"eval":"window.__say(\"TEST-voice new '$vp'\",true)","equals":"ok"},{"expect":"css:.thread","text":"Echo: TEST-voice new '$vp'","timeout":15000},{"wait":1000},{"eval":"window.__said.join(\"|\")","equals":"Voice mode on.|Echo: TEST-voice new '$vp'"},{"expect":"css:.voice-bar","text":"Listening"},{"expect":"role:button:Voice mode"},{"eval":"window.__live.running","equals":true},{"shot":"voice-new-session"},{"click":"role:button:Turn off"},{"expect":"css:.voice-bar","count":0}]'
done
```

### voice-mode-hands-free

Voice mode greets, listens, sends "TEST-voice hello" after the pause, reads
"Echo: TEST-voice hello" and listens again on a new recognition. A `[cmd]`
turn's approval is announced with the command and nothing approves it: after
the announcement the mic is off and the bar says "Waiting for your approval";
once Allow once is clicked the answer ("Ran it.") is read. While an answer is
read, an echo of it ("echo test barge one") is ignored, the user's own words
("TEST-wait actually") silence it and go in the box. Stop silences a reading;
Turn off ends it all, the mic is off and Dictate is back.

```sh
yv api '{"op":"session.create","engine":"codex","model":"fake-fast","effort":"low","cwd":"{{repo}}","worktree":true,"permission":"ask","text":"TEST-voice start"}' --wait '{"op":"created"}' --save voice_d=sessionId
yv drive 'session:{{voice_d}}' --viewport desktop --steps '[{"eval":"(()=>{window.__recs=[];window.__said=[];window.__hush=0;window.__speakMs=300;class R{constructor(){this.results=[];this.running=false;window.__recs.push(this)}start(){this.running=true;window.__live=this}stop(){this.running=false;setTimeout(()=>this.onend&&this.onend(),10)}abort(){this.running=false;setTimeout(()=>this.onend&&this.onend(),0)}}window.__say=(t,f)=>{const r=window.__live;if(!r||!r.running)return \"not listening\";const l=r.results[r.results.length-1];if(l&&!l.isFinal)r.results.pop();const x=[{transcript:t}];x.isFinal=!!f;r.results.push(x);r.onresult&&r.onresult({results:r.results});return \"ok\"};window.SpeechRecognition=R;window.webkitSpeechRecognition=R;window.SpeechSynthesisUtterance=class{constructor(t){this.text=t}};Object.defineProperty(window,\"speechSynthesis\",{configurable:true,value:{speak(u){window.__said.push(u.text);setTimeout(()=>u.onend&&u.onend(),window.__speakMs)},cancel(){window.__hush++}}});return 1})()"},{"expect":"css:.thread","text":"Echo: TEST-voice start"},{"click":"role:button:Voice mode"},{"expect":"css:.voice-bar","text":"Reading aloud"},{"eval":"window.__said.join(\"|\")","equals":"Voice mode on."},{"expect":"css:.voice-bar","text":"Listening"},{"expect":{"css":"button[aria-label=Dictate]"},"count":0},{"eval":"window.__say(\"TEST-voice hello\",true)","equals":"ok"},{"wait":200},{"expect":"label:Message","value":"TEST-voice hello"},{"shot":"voice-listening"},{"wait":2500},{"expect":"css:.thread","text":"Echo: TEST-voice hello"},{"wait":600},{"eval":"window.__said.join(\"|\")","equals":"Voice mode on.|Echo: TEST-voice hello"},{"expect":"css:.voice-bar","text":"Listening"},{"expect":"label:Message","value":""},{"eval":"window.__live.running && window.__recs.length>=2","equals":true},{"eval":"window.__say(\"[cmd] TEST-voice approve\",true)","equals":"ok"},{"wait":2500},{"expect":"role:button:Allow once"},{"wait":600},{"eval":"window.__said[window.__said.length-1]","equals":"Needs your approval: echo approved: needs to run a command"},{"expect":"css:.voice-bar","text":"Waiting for your approval"},{"eval":"window.__live.running","equals":false},{"wait":1500},{"expect":"role:button:Allow once"},{"shot":"voice-approval"},{"click":"role:button:Allow once"},{"expect":"css:.thread","text":"Ran it."},{"wait":800},{"eval":"window.__said[window.__said.length-1]","equals":"Ran it."},{"expect":"css:.voice-bar","text":"Listening"},{"eval":"(window.__speakMs=60000,1)"},{"eval":"window.__say(\"TEST-barge one\",true)","equals":"ok"},{"wait":2500},{"expect":"css:.voice-bar","text":"Reading aloud"},{"shot":"voice-speaking"},{"eval":"(window.__h0=window.__hush,window.__say(\"echo test barge one\",true))","equals":"ok"},{"wait":200},{"expect":"css:.voice-bar","text":"Reading aloud"},{"expect":"label:Message","value":""},{"eval":"window.__say(\"TEST-wait actually\",false)","equals":"ok"},{"wait":200},{"expect":"css:.voice-bar","text":"Listening"},{"eval":"window.__hush>window.__h0","equals":true},{"expect":"label:Message","value":"TEST-wait actually"},{"eval":"window.__say(\"TEST-wait actually\",true)","equals":"ok"},{"wait":200},{"fill":"label:Message","value":""},{"eval":"window.__say(\"TEST-barge two\",true)","equals":"ok"},{"wait":2500},{"expect":"css:.voice-bar","text":"Reading aloud"},{"click":"role:button:Stop reading aloud"},{"expect":"css:.voice-bar","text":"Listening"},{"eval":"(window.__h1=window.__hush,1)"},{"click":"role:button:Turn off voice mode"},{"expect":{"css":".voice-bar"},"count":0},{"expect":"role:button:Dictate"},{"eval":"window.__live.running===false && window.__hush>window.__h1","equals":true}]'
yv api '{"op":"session.create","engine":"codex","model":"fake-fast","effort":"low","cwd":"{{repo}}","worktree":true,"permission":"ask","text":"TEST-voice start"}' --wait '{"op":"created"}' --save voice_m=sessionId
yv drive 'session:{{voice_m}}' --viewport mobile --steps '[{"eval":"(()=>{window.__recs=[];window.__said=[];window.__hush=0;window.__speakMs=300;class R{constructor(){this.results=[];this.running=false;window.__recs.push(this)}start(){this.running=true;window.__live=this}stop(){this.running=false;setTimeout(()=>this.onend&&this.onend(),10)}abort(){this.running=false;setTimeout(()=>this.onend&&this.onend(),0)}}window.__say=(t,f)=>{const r=window.__live;if(!r||!r.running)return \"not listening\";const l=r.results[r.results.length-1];if(l&&!l.isFinal)r.results.pop();const x=[{transcript:t}];x.isFinal=!!f;r.results.push(x);r.onresult&&r.onresult({results:r.results});return \"ok\"};window.SpeechRecognition=R;window.webkitSpeechRecognition=R;window.SpeechSynthesisUtterance=class{constructor(t){this.text=t}};Object.defineProperty(window,\"speechSynthesis\",{configurable:true,value:{speak(u){window.__said.push(u.text);setTimeout(()=>u.onend&&u.onend(),window.__speakMs)},cancel(){window.__hush++}}});return 1})()"},{"expect":"css:.thread","text":"Echo: TEST-voice start"},{"click":"role:button:Voice mode"},{"expect":"css:.voice-bar","text":"Reading aloud"},{"eval":"window.__said.join(\"|\")","equals":"Voice mode on."},{"expect":"css:.voice-bar","text":"Listening"},{"expect":{"css":"button[aria-label=Dictate]"},"count":0},{"eval":"window.__say(\"TEST-voice hello\",true)","equals":"ok"},{"wait":200},{"expect":"label:Message","value":"TEST-voice hello"},{"shot":"voice-listening"},{"wait":2500},{"expect":"css:.thread","text":"Echo: TEST-voice hello"},{"wait":600},{"eval":"window.__said.join(\"|\")","equals":"Voice mode on.|Echo: TEST-voice hello"},{"expect":"css:.voice-bar","text":"Listening"},{"expect":"label:Message","value":""},{"eval":"window.__live.running && window.__recs.length>=2","equals":true},{"eval":"window.__say(\"[cmd] TEST-voice approve\",true)","equals":"ok"},{"wait":2500},{"expect":"role:button:Allow once"},{"wait":600},{"eval":"window.__said[window.__said.length-1]","equals":"Needs your approval: echo approved: needs to run a command"},{"expect":"css:.voice-bar","text":"Waiting for your approval"},{"eval":"window.__live.running","equals":false},{"wait":1500},{"expect":"role:button:Allow once"},{"shot":"voice-approval"},{"click":"role:button:Allow once"},{"expect":"css:.thread","text":"Ran it."},{"wait":800},{"eval":"window.__said[window.__said.length-1]","equals":"Ran it."},{"expect":"css:.voice-bar","text":"Listening"},{"eval":"(window.__speakMs=60000,1)"},{"eval":"window.__say(\"TEST-barge one\",true)","equals":"ok"},{"wait":2500},{"expect":"css:.voice-bar","text":"Reading aloud"},{"shot":"voice-speaking"},{"eval":"(window.__h0=window.__hush,window.__say(\"echo test barge one\",true))","equals":"ok"},{"wait":200},{"expect":"css:.voice-bar","text":"Reading aloud"},{"expect":"label:Message","value":""},{"eval":"window.__say(\"TEST-wait actually\",false)","equals":"ok"},{"wait":200},{"expect":"css:.voice-bar","text":"Listening"},{"eval":"window.__hush>window.__h0","equals":true},{"expect":"label:Message","value":"TEST-wait actually"},{"eval":"window.__say(\"TEST-wait actually\",true)","equals":"ok"},{"wait":200},{"fill":"label:Message","value":""},{"eval":"window.__say(\"TEST-barge two\",true)","equals":"ok"},{"wait":2500},{"expect":"css:.voice-bar","text":"Reading aloud"},{"click":"role:button:Stop reading aloud"},{"expect":"css:.voice-bar","text":"Listening"},{"eval":"(window.__h1=window.__hush,1)"},{"click":"role:button:Turn off voice mode"},{"expect":{"css":".voice-bar"},"count":0},{"expect":"role:button:Dictate"},{"eval":"window.__live.running===false && window.__hush>window.__h1","equals":true}]'
```

### voice-mode-webkit-results

WebKit (Safari, the desktop app, the old iOS shell) reports one result whose
transcript grows while it listens, instead of Chrome's result per phrase. The
greeting's echo ("Voice mode on") is ignored, and what the user says next, in
the same growing result, still fills the box and is sent after the pause.
It used to be skipped with the echo, so voice mode never sent anything there.

```sh
yv api '{"op":"session.create","engine":"codex","model":"fake-fast","effort":"low","cwd":"{{repo}}","worktree":true,"permission":"ask","text":"TEST-voice start"}' --wait '{"op":"created"}' --save voice_wk_d=sessionId
yv drive 'session:{{voice_wk_d}}' --viewport desktop --steps '[{"eval":"(()=>{window.__recs=[];window.__said=[];window.__hush=0;window.__speakMs=1500;class R{constructor(){this.results=[];this.running=false;window.__recs.push(this)}start(){this.running=true;window.__live=this}stop(){this.running=false;setTimeout(()=>this.onend&&this.onend(),10)}abort(){this.running=false;setTimeout(()=>this.onend&&this.onend(),0)}}window.__grow=(t)=>{const r=window.__live;if(!r||!r.running)return \"not listening\";const l=r.results[0];const x=[{transcript:((l?l[0].transcript:\"\")+\" \"+t).trim()}];x.isFinal=false;r.results=[x];r.onresult&&r.onresult({results:r.results});return \"ok\"};window.SpeechRecognition=R;window.webkitSpeechRecognition=R;window.SpeechSynthesisUtterance=class{constructor(t){this.text=t}};Object.defineProperty(window,\"speechSynthesis\",{configurable:true,value:{speak(u){window.__said.push(u.text);setTimeout(()=>u.onend&&u.onend(),window.__speakMs)},cancel(){window.__hush++}}});return 1})()"},{"expect":"css:.thread","text":"Echo: TEST-voice start"},{"click":"role:button:Voice mode"},{"expect":"css:.voice-bar","text":"Reading aloud"},{"eval":"window.__grow(\"Voice mode on\")","equals":"ok"},{"wait":200},{"expect":"label:Message","value":""},{"expect":"css:.voice-bar","text":"Listening","timeout":5000},{"eval":"window.__grow(\"TEST-webkit hello\")","equals":"ok"},{"wait":200},{"expect":"label:Message","value":"TEST-webkit hello"},{"shot":"webkit-listening"},{"wait":2500},{"expect":"css:.thread","text":"Echo: TEST-webkit hello"},{"click":"role:button:Turn off voice mode"},{"expect":{"css":".voice-bar"},"count":0}]'
yv api '{"op":"session.create","engine":"codex","model":"fake-fast","effort":"low","cwd":"{{repo}}","worktree":true,"permission":"ask","text":"TEST-voice start"}' --wait '{"op":"created"}' --save voice_wk_m=sessionId
yv drive 'session:{{voice_wk_m}}' --viewport mobile --steps '[{"eval":"(()=>{window.__recs=[];window.__said=[];window.__hush=0;window.__speakMs=1500;class R{constructor(){this.results=[];this.running=false;window.__recs.push(this)}start(){this.running=true;window.__live=this}stop(){this.running=false;setTimeout(()=>this.onend&&this.onend(),10)}abort(){this.running=false;setTimeout(()=>this.onend&&this.onend(),0)}}window.__grow=(t)=>{const r=window.__live;if(!r||!r.running)return \"not listening\";const l=r.results[0];const x=[{transcript:((l?l[0].transcript:\"\")+\" \"+t).trim()}];x.isFinal=false;r.results=[x];r.onresult&&r.onresult({results:r.results});return \"ok\"};window.SpeechRecognition=R;window.webkitSpeechRecognition=R;window.SpeechSynthesisUtterance=class{constructor(t){this.text=t}};Object.defineProperty(window,\"speechSynthesis\",{configurable:true,value:{speak(u){window.__said.push(u.text);setTimeout(()=>u.onend&&u.onend(),window.__speakMs)},cancel(){window.__hush++}}});return 1})()"},{"expect":"css:.thread","text":"Echo: TEST-voice start"},{"click":"role:button:Voice mode"},{"expect":"css:.voice-bar","text":"Reading aloud"},{"eval":"window.__grow(\"Voice mode on\")","equals":"ok"},{"wait":200},{"expect":"label:Message","value":""},{"expect":"css:.voice-bar","text":"Listening","timeout":5000},{"eval":"window.__grow(\"TEST-webkit hello\")","equals":"ok"},{"wait":200},{"expect":"label:Message","value":"TEST-webkit hello"},{"shot":"webkit-listening"},{"wait":2500},{"expect":"css:.thread","text":"Echo: TEST-webkit hello"},{"click":"role:button:Turn off voice mode"},{"expect":{"css":".voice-bar"},"count":0}]'
```

### voice-stop-word

"stop" said over an answer (once final: an interim "stop" may grow into a
request) silences it, back to listening with an empty box; Escape then turns
voice mode off.

```sh
yv drive 'session:{{sid_echo}}' --viewport desktop --steps '[{"eval":"(()=>{window.__recs=[];window.__said=[];window.__hush=0;window.__speakMs=300;class R{constructor(){this.results=[];this.running=false;window.__recs.push(this)}start(){this.running=true;window.__live=this}stop(){this.running=false;setTimeout(()=>this.onend&&this.onend(),10)}abort(){this.running=false;setTimeout(()=>this.onend&&this.onend(),0)}}window.__say=(t,f)=>{const r=window.__live;if(!r||!r.running)return \"not listening\";const l=r.results[r.results.length-1];if(l&&!l.isFinal)r.results.pop();const x=[{transcript:t}];x.isFinal=!!f;r.results.push(x);r.onresult&&r.onresult({results:r.results});return \"ok\"};window.SpeechRecognition=R;window.webkitSpeechRecognition=R;window.SpeechSynthesisUtterance=class{constructor(t){this.text=t}};Object.defineProperty(window,\"speechSynthesis\",{configurable:true,value:{speak(u){window.__said.push(u.text);setTimeout(()=>u.onend&&u.onend(),window.__speakMs)},cancel(){window.__hush++}}});return 1})()"},{"eval":"(window.__speakMs=60000,1)"},{"click":"role:button:Voice mode"},{"expect":"css:.voice-bar","text":"Reading aloud"},{"eval":"(window.__h0=window.__hush,window.__say(\"stop\",false))","equals":"ok"},{"wait":200},{"expect":"css:.voice-bar","text":"Reading aloud"},{"eval":"window.__say(\"stop\",true)","equals":"ok"},{"wait":200},{"expect":"css:.voice-bar","text":"Listening"},{"eval":"window.__hush>window.__h0","equals":true},{"expect":"label:Message","value":""},{"press":"Escape"},{"expect":{"css":".voice-bar"},"count":0},{"eval":"window.__live.running","equals":false}]'
yv drive 'session:{{sid_echo}}' --viewport mobile --steps '[{"eval":"(()=>{window.__recs=[];window.__said=[];window.__hush=0;window.__speakMs=300;class R{constructor(){this.results=[];this.running=false;window.__recs.push(this)}start(){this.running=true;window.__live=this}stop(){this.running=false;setTimeout(()=>this.onend&&this.onend(),10)}abort(){this.running=false;setTimeout(()=>this.onend&&this.onend(),0)}}window.__say=(t,f)=>{const r=window.__live;if(!r||!r.running)return \"not listening\";const l=r.results[r.results.length-1];if(l&&!l.isFinal)r.results.pop();const x=[{transcript:t}];x.isFinal=!!f;r.results.push(x);r.onresult&&r.onresult({results:r.results});return \"ok\"};window.SpeechRecognition=R;window.webkitSpeechRecognition=R;window.SpeechSynthesisUtterance=class{constructor(t){this.text=t}};Object.defineProperty(window,\"speechSynthesis\",{configurable:true,value:{speak(u){window.__said.push(u.text);setTimeout(()=>u.onend&&u.onend(),window.__speakMs)},cancel(){window.__hush++}}});return 1})()"},{"eval":"(window.__speakMs=60000,1)"},{"click":"role:button:Voice mode"},{"expect":"css:.voice-bar","text":"Reading aloud"},{"eval":"(window.__h0=window.__hush,window.__say(\"stop\",false))","equals":"ok"},{"wait":200},{"expect":"css:.voice-bar","text":"Reading aloud"},{"eval":"window.__say(\"stop\",true)","equals":"ok"},{"wait":200},{"expect":"css:.voice-bar","text":"Listening"},{"eval":"window.__hush>window.__h0","equals":true},{"expect":"label:Message","value":""},{"press":"Escape"},{"expect":{"css":".voice-bar"},"count":0},{"eval":"window.__live.running","equals":false}]'
```

### voice-with-quote

A quote card from "Comment" on part of an answer goes out with the spoken text
when voice mode sends: the bubble shows the quote and the words.

```sh
yv api '{"op":"session.create","engine":"codex","model":"fake-fast","effort":"low","cwd":"{{repo}}","worktree":true,"permission":"ask","text":"TEST-voice start"}' --wait '{"op":"created"}' --save voice_qd=sessionId
yv drive 'session:{{voice_qd}}' --viewport desktop --steps '[{"eval":"(()=>{window.__recs=[];window.__said=[];window.__hush=0;window.__speakMs=300;class R{constructor(){this.results=[];this.running=false;window.__recs.push(this)}start(){this.running=true;window.__live=this}stop(){this.running=false;setTimeout(()=>this.onend&&this.onend(),10)}abort(){this.running=false;setTimeout(()=>this.onend&&this.onend(),0)}}window.__say=(t,f)=>{const r=window.__live;if(!r||!r.running)return \"not listening\";const l=r.results[r.results.length-1];if(l&&!l.isFinal)r.results.pop();const x=[{transcript:t}];x.isFinal=!!f;r.results.push(x);r.onresult&&r.onresult({results:r.results});return \"ok\"};window.SpeechRecognition=R;window.webkitSpeechRecognition=R;window.SpeechSynthesisUtterance=class{constructor(t){this.text=t}};Object.defineProperty(window,\"speechSynthesis\",{configurable:true,value:{speak(u){window.__said.push(u.text);setTimeout(()=>u.onend&&u.onend(),window.__speakMs)},cancel(){window.__hush++}}});return 1})()"},{"expect":"css:.thread","text":"Echo: TEST-voice start"},{"eval":"(() => { const p = [...document.querySelectorAll(\".thread .prose p\")].find((e) => e.textContent === \"Echo: TEST-voice start\"); p.scrollIntoView({ block: \"center\" }); const r = document.createRange(); r.selectNodeContents(p); const s = getSelection(); s.removeAllRanges(); s.addRange(r); return s.toString(); })()","equals":"Echo: TEST-voice start"},{"click":{"role":"button","name":"Comment","exact":true}},{"expect":{"css":".composer .quote-card"},"text":"Echo: TEST-voice start"},{"click":"role:button:Voice mode"},{"expect":"css:.voice-bar","text":"Listening"},{"eval":"window.__say(\"TEST-about that\",true)","equals":"ok"},{"wait":200},{"expect":"label:Message","value":"TEST-about that"},{"shot":"voice-with-quote"},{"wait":2500},{"expect":{"css":".bubble .bubble-quote","hasText":"Echo: TEST-voice start"}},{"expect":{"css":".bubble","hasText":"TEST-about that"}},{"expect":{"css":".composer .quote-card"},"count":0},{"click":"role:button:Turn off voice mode"},{"expect":{"css":".voice-bar"},"count":0}]'
yv api '{"op":"session.create","engine":"codex","model":"fake-fast","effort":"low","cwd":"{{repo}}","worktree":true,"permission":"ask","text":"TEST-voice start"}' --wait '{"op":"created"}' --save voice_qm=sessionId
yv drive 'session:{{voice_qm}}' --viewport mobile --steps '[{"eval":"(()=>{window.__recs=[];window.__said=[];window.__hush=0;window.__speakMs=300;class R{constructor(){this.results=[];this.running=false;window.__recs.push(this)}start(){this.running=true;window.__live=this}stop(){this.running=false;setTimeout(()=>this.onend&&this.onend(),10)}abort(){this.running=false;setTimeout(()=>this.onend&&this.onend(),0)}}window.__say=(t,f)=>{const r=window.__live;if(!r||!r.running)return \"not listening\";const l=r.results[r.results.length-1];if(l&&!l.isFinal)r.results.pop();const x=[{transcript:t}];x.isFinal=!!f;r.results.push(x);r.onresult&&r.onresult({results:r.results});return \"ok\"};window.SpeechRecognition=R;window.webkitSpeechRecognition=R;window.SpeechSynthesisUtterance=class{constructor(t){this.text=t}};Object.defineProperty(window,\"speechSynthesis\",{configurable:true,value:{speak(u){window.__said.push(u.text);setTimeout(()=>u.onend&&u.onend(),window.__speakMs)},cancel(){window.__hush++}}});return 1})()"},{"expect":"css:.thread","text":"Echo: TEST-voice start"},{"eval":"(() => { const p = [...document.querySelectorAll(\".thread .prose p\")].find((e) => e.textContent === \"Echo: TEST-voice start\"); p.scrollIntoView({ block: \"center\" }); const r = document.createRange(); r.selectNodeContents(p); const s = getSelection(); s.removeAllRanges(); s.addRange(r); return s.toString(); })()","equals":"Echo: TEST-voice start"},{"click":{"role":"button","name":"Comment","exact":true}},{"expect":{"css":".composer .quote-card"},"text":"Echo: TEST-voice start"},{"click":"role:button:Voice mode"},{"expect":"css:.voice-bar","text":"Listening"},{"eval":"window.__say(\"TEST-about that\",true)","equals":"ok"},{"wait":200},{"expect":"label:Message","value":"TEST-about that"},{"shot":"voice-with-quote"},{"wait":2500},{"expect":{"css":".bubble .bubble-quote","hasText":"Echo: TEST-voice start"}},{"expect":{"css":".bubble","hasText":"TEST-about that"}},{"expect":{"css":".composer .quote-card"},"count":0},{"click":"role:button:Turn off voice mode"},{"expect":{"css":".voice-bar"},"count":0}]'
```

### voice-unavailable

Without speech recognition (Firefox) the mic is greyed out (`aria-disabled`,
the reason as its tooltip), pressing it says why under the box and leaves the
typed text alone, and voice mode is not offered. The click goes through the
DOM: Playwright refuses to click an `aria-disabled` button.

```sh
yv drive 'session:{{sid_echo}}' --viewport desktop --steps '[{"eval":"(()=>{delete window.SpeechRecognition;delete window.webkitSpeechRecognition;return typeof window.webkitSpeechRecognition})()","equals":"undefined"},{"fill":"label:Message","value":"TEST-typed"},{"expect":"role:button:Dictate (not available here)"},{"expect":{"css":"button[aria-label=\"Voice mode\"][aria-disabled=\"true\"]"},"count":1},{"eval":"document.querySelector(\".mic-btn\").getAttribute(\"aria-disabled\")","equals":"true"},{"eval":"document.querySelector(\".mic-btn\").title","equals":"Voice input is not available in this browser. Chrome, Edge and Safari have it."},{"eval":"(document.querySelector(\".mic-btn\").click(),1)"},{"expect":"css:.voice-error","text":"not available in this browser"},{"expect":"label:Message","value":"TEST-typed"},{"shot":"unavailable"}]'
yv drive 'session:{{sid_echo}}' --viewport mobile --steps '[{"eval":"(()=>{delete window.SpeechRecognition;delete window.webkitSpeechRecognition;return typeof window.webkitSpeechRecognition})()","equals":"undefined"},{"fill":"label:Message","value":"TEST-typed"},{"expect":"role:button:Dictate (not available here)"},{"expect":{"css":"button[aria-label=\"Voice mode\"][aria-disabled=\"true\"]"},"count":1},{"eval":"document.querySelector(\".mic-btn\").getAttribute(\"aria-disabled\")","equals":"true"},{"eval":"document.querySelector(\".mic-btn\").title","equals":"Voice input is not available in this browser. Chrome, Edge and Safari have it."},{"eval":"(document.querySelector(\".mic-btn\").click(),1)"},{"expect":"css:.voice-error","text":"not available in this browser"},{"expect":"label:Message","value":"TEST-typed"},{"shot":"unavailable"}]'
```

### voice-unavailable-in-the-app

Viewports: both
The desktop app's window is a web view the page cannot open a microphone
from, so the mic and voice mode cannot listen there. Pressing either says so
in the app's words and offers the place that does listen — Safari on a Mac,
where the Mac's own dictation also works — as a link that opens this page in
the browser.

```sh
APPSTEPS='[{"eval":"(()=>{ window.__TAURI__ = {}; window.__CREW_APP_MENU__ = true; delete window.SpeechRecognition; delete window.webkitSpeechRecognition; return typeof window.webkitSpeechRecognition })()","equals":"undefined"},{"fill":"label:Message","value":"TEST-typed"},{"eval":"document.querySelector(\".mic-btn\").title.includes(\"Open Crew in Safari\")","equals":true},{"eval":"document.querySelector(\".mic-btn\").title.includes(\"dictation\")","equals":true},{"eval":"(document.querySelector(\".mic-btn\").click(), 1)"},{"expect":"css:.voice-error","text":"Open Crew in Safari"},{"expect":"role:link:Open in a browser"},{"eval":"document.querySelector(\".voice-away\").target","equals":"_blank"},{"eval":"document.querySelector(\".voice-away\").href === location.href","equals":true},{"shot":"app-unavailable"},{"eval":"(document.querySelector(\".voice-btn\").click(), 1)"},{"expect":"css:.voice-error","text":"Open Crew in Safari"}]'
yv drive 'session:{{sid_echo}}' --viewport desktop --steps "$APPSTEPS"
yv drive 'session:{{sid_echo}}' --viewport mobile --steps "$APPSTEPS"
```

### voice-mic-blocked

When recognition reports `not-allowed`, dictation and voice mode both say the
microphone is blocked (with where to allow it) and stay off.

```sh
yv drive 'session:{{sid_echo}}' --viewport desktop --steps '[{"eval":"(()=>{class B{start(){setTimeout(()=>{this.onerror&&this.onerror({error:\"not-allowed\"});this.onend&&this.onend()},20)}stop(){}abort(){}};window.SpeechRecognition=B;window.webkitSpeechRecognition=B;return 1})()"},{"click":"role:button:Dictate"},{"expect":"css:.voice-error","text":"microphone is blocked"},{"expect":"role:button:Dictate"},{"click":"role:button:Voice mode"},{"expect":"css:.voice-error","text":"microphone is blocked"},{"expect":{"css":".voice-bar"},"count":0},{"eval":"document.querySelector(\".voice-btn\").getAttribute(\"aria-pressed\")","equals":"false"},{"shot":"blocked"}]'
yv drive 'session:{{sid_echo}}' --viewport mobile --steps '[{"eval":"(()=>{class B{start(){setTimeout(()=>{this.onerror&&this.onerror({error:\"not-allowed\"});this.onend&&this.onend()},20)}stop(){}abort(){}};window.SpeechRecognition=B;window.webkitSpeechRecognition=B;return 1})()"},{"click":"role:button:Dictate"},{"expect":"css:.voice-error","text":"microphone is blocked"},{"expect":"role:button:Dictate"},{"click":"role:button:Voice mode"},{"expect":"css:.voice-error","text":"microphone is blocked"},{"expect":{"css":".voice-bar"},"count":0},{"eval":"document.querySelector(\".voice-btn\").getAttribute(\"aria-pressed\")","equals":"false"},{"shot":"blocked"}]'
```

### voice-settings

Viewports: desktop and mobile. Its own iso, `voice-settings`, whose models
folder holds a fake Base and Base (English) next to a stub `whisper-cli`, and
whose catalogue is served by a local server holding a fake Tiny. Desktop:
Portuguese hides Base (English) and is saved on the host; Download Tiny shows
it fetched and in use; the Reading voice lists only the Portuguese voices
(Luciana first: on-device) and keeps Luciana in this browser. Mobile, after a
reload: still Portuguese and Tiny; English brings Base (English) back.

```sh
W=$(mktemp -d); mkdir -p "$W/models" "$W/served"
printf '#!/bin/sh\n' > "$W/whisper-cli"; chmod +x "$W/whisper-cli"
head -c 2000 /dev/zero > "$W/models/ggml-base-q5_1.bin"
head -c 2000 /dev/zero > "$W/models/ggml-base.en-q5_1.bin"
head -c 400000 /dev/urandom > "$W/served/ggml-tiny-q5_1.bin"
P=$(python3 -I -c 'import socket;s=socket.socket();s.bind(("127.0.0.1",0));print(s.getsockname()[1])')
python3 -I -m http.server "$P" --bind 127.0.0.1 --directory "$W/served" >/dev/null 2>&1 &
SERVER=$!
trap 'kill $SERVER; yv iso down --name voice-settings >/dev/null; rm -rf "$W"' EXIT
yv iso up --name voice-settings --env "YARD_WHISPER_DIR=$W,YARD_WHISPER_MODELS_URL=http://127.0.0.1:$P"
yv iso seed --name voice-settings
VOICES='(()=>{const v=(name,lang,local)=>({voiceURI:"uri:"+name,name,lang,localService:local});const list=[v("Samantha","en-US",true),v("Google português do Brasil","pt-BR",false),v("Luciana","pt-BR",true),v("Monica","es-ES",true)];Object.defineProperty(window,"speechSynthesis",{configurable:true,value:{getVoices:()=>list,addEventListener(){},removeEventListener(){},speak(){},cancel(){}}});location.hash="#/settings";return 1})()'
yv drive new --iso voice-settings --viewport desktop --steps '[{"expect":"label:Message"},{"eval":'"$(printf %s "$VOICES" | jq -Rs .)"'},{"expect":"role:heading:Voice"},{"expect":{"css":".voice-model.active","hasText":"Base"}},{"expect":{"css":".voice-model","hasText":"Base (English)"}},{"click":"role:button:Spoken language"},{"click":"role:menuitemradio:Português"},{"expect":{"css":".voice-model","hasText":"Base (English)"},"count":0},{"expect":"text:English-only models are hidden"},{"click":"role:button:Download Tiny"},{"expect":{"css":".voice-model.active","hasText":"Tiny"},"timeout":15000},{"expect":{"css":".voice-model.active","hasText":"In use"}},{"click":"role:button:Reading voice"},{"expect":{"css":"[role=menuitemradio]","hasText":"Samantha"},"count":0},{"eval":"[...document.querySelectorAll(\"[role=menuitemradio]\")].map(e=>e.textContent).join(\"|\")","equals":"Browser default|Luciana (pt-BR)|Google português do Brasil (pt-BR) · online"},{"click":"role:menuitemradio:Luciana (pt-BR)"},{"eval":"localStorage.getItem(\"yard.voice.reading\")","equals":"{\"lang\":\"pt\",\"voice\":\"uri:Luciana\"}"},{"shot":"voice-settings"}]'
yv api '{"op":"voice.status"}' --iso voice-settings --wait '{"op":"voice.status","voice":{"available":true,"language":"pt","model":"ggml-tiny-q5_1.bin"}}' --timeout 5000
cmp "$W/served/ggml-tiny-q5_1.bin" "$W/models/ggml-tiny-q5_1.bin"
yv drive new --iso voice-settings --viewport mobile --steps '[{"expect":"label:Message"},{"eval":'"$(printf %s "$VOICES" | jq -Rs .)"'},{"expect":"role:heading:Voice"},{"expect":{"css":".voice-model.active","hasText":"Tiny"}},{"expect":{"css":".voice-model","hasText":"Base (English)"},"count":0},{"eval":"(()=>{const r=document.querySelector(\".voice-settings\").getBoundingClientRect();return r.right<=document.documentElement.clientWidth&&document.documentElement.scrollWidth<=document.documentElement.clientWidth})()","equals":true},{"eval":"document.querySelector(\".voice-settings\").scrollIntoView()"},{"shot":"voice-settings-pt"},{"click":"role:button:Spoken language"},{"click":"role:menuitemradio:English"},{"expect":{"css":".voice-model","hasText":"Base (English)"}},{"expect":{"css":".voice-model.active","hasText":"Tiny"}},{"shot":"voice-settings-en"}]'
yv api '{"op":"voice.status"}' --iso voice-settings --wait '{"op":"voice.status","voice":{"language":"en","model":"ggml-tiny-q5_1.bin"}}' --timeout 5000
```

### voice-mode-reads-with-the-chosen-voice

The reading voice and language chosen in Settings, Voice are what voice mode
reads with: with Luciana kept in this browser, "Voice mode on." and the
answer are spoken by Luciana in pt-BR; with only Portuguese kept (no voice),
the browser's default reads in `pt`.

```sh
for vp in desktop mobile; do
  yv drive 'session:{{sid_echo}}' --viewport $vp --steps '[{"eval":"(()=>{localStorage.setItem(\"yard.voice.reading\",JSON.stringify({lang:\"pt\",voice:\"uri:Luciana\"}));const luciana={voiceURI:\"uri:Luciana\",name:\"Luciana\",lang:\"pt-BR\",localService:true};window.__recs=[];window.__said=[];class R{constructor(){this.results=[];this.running=false;window.__recs.push(this)}start(){this.running=true;window.__live=this}stop(){this.running=false;setTimeout(()=>this.onend&&this.onend(),10)}abort(){this.running=false;setTimeout(()=>this.onend&&this.onend(),0)}}window.__say=(t,f)=>{const r=window.__live;if(!r||!r.running)return \"not listening\";const x=[{transcript:t}];x.isFinal=!!f;r.results.push(x);r.onresult&&r.onresult({results:r.results});return \"ok\"};window.SpeechRecognition=R;window.webkitSpeechRecognition=R;window.SpeechSynthesisUtterance=class{constructor(t){this.text=t}};Object.defineProperty(window,\"speechSynthesis\",{configurable:true,value:{getVoices:()=>[luciana],speak(u){window.__said.push(u.text+\"@\"+(u.voice?u.voice.name:\"default\")+\"/\"+u.lang);setTimeout(()=>u.onend&&u.onend(),300)},cancel(){}}});return 1})()"},{"expect":"label:Message"},{"click":"role:button:Voice mode"},{"expect":"css:.voice-bar","text":"Listening"},{"eval":"window.__said[0]","equals":"Voice mode on.@Luciana/pt-BR"},{"eval":"window.__say(\"TEST-voz '$vp'\",true)","equals":"ok"},{"expect":"css:.thread","text":"Echo: TEST-voz '$vp'","timeout":15000},{"wait":1000},{"eval":"window.__said[window.__said.length-1]","equals":"Echo: TEST-voz '$vp'@Luciana/pt-BR"},{"click":"role:button:Turn off"},{"eval":"(localStorage.setItem(\"yard.voice.reading\",JSON.stringify({lang:\"pt\"})),window.__said=[],1)"},{"click":"role:button:Voice mode"},{"expect":"css:.voice-bar","text":"Listening"},{"eval":"window.__said[0]","equals":"Voice mode on.@default/pt"},{"click":"role:button:Turn off"},{"eval":"(localStorage.removeItem(\"yard.voice.reading\"),1)"}]'
done
```

### remote-session-dictation

A hub with no model connects to a server with a scripted transcriber. The
recorder must deliver its clip there and leave the transcript in the draft.

```sh
W=$(mktemp -d)
trap 'yv iso down --name voice-remote >/dev/null; rm -rf "$W"' EXIT
mkdir "$W/models"
printf '#!/bin/sh\necho TEST-remote-words\n' > "$W/whisper-cli"
chmod +x "$W/whisper-cli"
touch "$W/models/ggml-small.bin"
export YV_FAKE_AUDIO="$W/mic.wav"
ffmpeg -loglevel error -f lavfi -i 'sine=frequency=440:duration=2' -af 'adelay=500,apad=pad_dur=6' -ar 48000 "$YV_FAKE_AUDIO"
yv var set remote_port "$(yv iso up --name voice-remote --env "YARD_WHISPER_DIR=$W" | jq -er .iso.port)"
yv var set remote_work "$(yv var get work --iso voice-remote | jq -er .value)"
yv api '{"op":"host.add","name":"TEST-remote","kind":"direct","url":"ws://127.0.0.1:{{remote_port}}/ws"}' --wait '{"op":"hosts","hosts":[{"name":"TEST-remote","status":"connected"}]}' --save remote_id='hosts[name=TEST-remote].id'
yv api '{"op":"session.create","host":"{{remote_id}}","engine":"codex","model":"fake-fast","effort":"low","cwd":"{{remote_work}}","text":"TEST-on the remote"}' --wait '{"op":"created"}' --save rsid=sessionId
yv drive 'session:{{rsid}}' --steps '[{"expect":"label:Message"},{"wait":1500},{"click":"role:button:Dictate"},{"expect":"css:.composer textarea:not(:placeholder-shown)","timeout":12000},{"expect":"label:Message","value":"TEST-remote-words"},{"click":"role:button:Stop dictation"},{"shot":"remote-draft"}]'
yv api '{"op":"host.remove","hostId":"{{remote_id}}"}' --wait '{"op":"hosts","hosts":[]}'
```

## Gotchas

- The stubs stand in for the browser's speech engines: real recognition,
  real voices, the permission prompts and echo cancellation through real
  speakers are not exercised here (see docs/ARCHITECTURE.md, Voice).
- The desktop app (WKWebView) cannot run here; its microphone and speech
  permissions are only checked on a Mac.

### dictation-by-the-host

The real recording path, against an iso with whisper (`yv iso up --env
YARD_WHISPER_DIR=$HOME/.local/share/crew/whisper`, after
`scripts/install-whisper.sh`). Chromium's fake microphone plays a recording
(`YV_FAKE_AUDIO`, a WAV: 1 s of silence, "And so my fellow Americans, ask not",
4 s of silence; make it from whisper.cpp's `samples/jfk.wav`). Dictation fills
the box with the words a second after each pause.

```sh
export YV_FAKE_AUDIO=$PWD/fake-mic.wav
for vp in desktop mobile; do
  yv drive 'session:{{sid_echo}}' --viewport $vp --steps '[{"expect":"label:Message"},{"wait":2500},{"click":"role:button:Dictate"},{"expect":"role:button:Stop dictation"},{"wait":12000},{"eval":"(()=>{const v=document.querySelector(\"textarea\")?.value||\"\";return /fellow americans/i.test(v)&&/ask not/i.test(v)})()","equals":true},{"shot":"dictated-by-the-host"},{"click":"role:button:Stop dictation"},{"expect":"role:button:Dictate"}]'
done
```

### dictation-by-the-host-webkit-policy

Safari, iOS Safari and the Mac app's web view keep an `AudioContext` suspended
unless it is made (or resumed) inside the click's gesture; `getUserMedia`
resolves after that gesture is gone, so a context made after the await reads
silence forever and neither dictation nor voice mode ever sends. Chromium's
test flag for the fake microphone hides this. This wraps `AudioContext` in
that policy and dictation must still hear the recording. Same iso and fake
microphone as above.

```sh
export YV_FAKE_AUDIO=$PWD/fake-mic.wav
for vp in desktop mobile; do
  yv drive 'session:{{sid_echo}}' --viewport $vp --steps '[{"expect":"label:Message"},{"eval":"(()=>{const Real=window.AudioContext||window.webkitAudioContext;window.__gesture=false;document.addEventListener(\"click\",()=>{window.__gesture=true;setTimeout(()=>{window.__gesture=false},0)},true);function SafariLike(...a){const ctx=new Real(...a);const resume=ctx.resume.bind(ctx);if(!window.__gesture){ctx.suspend();ctx.resume=()=>window.__gesture?resume():Promise.resolve()}return ctx}window.AudioContext=SafariLike;window.webkitAudioContext=SafariLike;return 1})()"},{"wait":2500},{"click":"role:button:Dictate"},{"expect":"role:button:Stop dictation"},{"wait":12000},{"eval":"(()=>{const v=document.querySelector(\"textarea\")?.value||\"\";return /fellow americans/i.test(v)})()","equals":true},{"shot":"dictated-by-the-host-webkit"},{"click":"role:button:Stop dictation"},{"expect":"role:button:Dictate"}]'
done
```

### voice-mode-by-the-host-webkit-policy

Hands-free voice mode keeps hearing after its first message under the same
WebKit policy: it listens again after reading the answer, outside any click's
gesture, so the recorder reuses the AudioContext the click made (one per page,
kept open) instead of making a new suspended one. Two messages must be sent
and both answers read aloud. Same iso, fake microphone and policy wrapper as
above.

```sh
export YV_FAKE_AUDIO=$PWD/fake-mic.wav
for vp in desktop mobile; do
  yv drive 'session:{{sid_echo}}' --viewport $vp --steps '[{"eval":"(()=>{const Real=window.AudioContext||window.webkitAudioContext;window.__gesture=false;document.addEventListener(\"click\",()=>{window.__gesture=true;setTimeout(()=>{window.__gesture=false},0)},true);function SafariLike(...a){const ctx=new Real(...a);const resume=ctx.resume.bind(ctx);if(!window.__gesture){ctx.suspend();ctx.resume=()=>window.__gesture?resume():Promise.resolve()}return ctx}window.AudioContext=SafariLike;window.webkitAudioContext=SafariLike;window.__said=[];window.SpeechSynthesisUtterance=class{constructor(t){this.text=t}};Object.defineProperty(window,\"speechSynthesis\",{configurable:true,value:{speak(u){window.__said.push(u.text);setTimeout(()=>u.onend&&u.onend(),300)},cancel(){}}});return 1})()"},{"expect":"label:Message"},{"wait":2500},{"eval":"(window.__before=(document.querySelector(\".thread\")?.textContent.match(/Echo:/g)||[]).length,1)"},{"click":"css:.voice-btn"},{"expect":"css:.voice-bar","text":"Listening"},{"wait":45000},{"eval":"(()=>{const n=(document.querySelector(\".thread\")?.textContent.match(/Echo:/g)||[]).length;return n-window.__before>=2&&window.__said.filter(t=>/^Echo:/.test(t)).length>=2})()","equals":true},{"shot":"voice-mode-by-the-host-webkit"},{"click":"role:button:Turn off"},{"expect":"css:.voice-bar","count":0}]'
done
```

### voice-mode-by-the-host

Voice mode on the same iso and recording: it hears the words, sends them after
the pause, and reads the echo aloud (`speechSynthesis` is stubbed: headless
Chromium has no voices).

```sh
export YV_FAKE_AUDIO=$PWD/fake-mic.wav
for vp in desktop mobile; do
  yv drive 'session:{{sid_echo}}' --viewport $vp --steps '[{"eval":"(()=>{window.__said=[];window.SpeechSynthesisUtterance=class{constructor(t){this.text=t}};Object.defineProperty(window,\"speechSynthesis\",{configurable:true,value:{speak(u){window.__said.push(u.text);setTimeout(()=>u.onend&&u.onend(),300)},cancel(){}}});return 1})()"},{"expect":"label:Message"},{"wait":2500},{"eval":"(()=>{window.__before=(document.querySelector(\".thread\")?.textContent.match(/Echo: And so my fellow Americans/gi)||[]).length;return 1})()"},{"click":"role:button:Voice mode"},{"expect":"css:.voice-bar","text":"Listening"},{"wait":20000},{"eval":"(()=>{const n=(document.querySelector(\".thread\")?.textContent.match(/Echo: And so my fellow Americans/gi)||[]).length;return n>window.__before && window.__said.some(t=>/Echo: And so my fellow Americans/i.test(t))})()","equals":true},{"shot":"voice-mode-by-the-host"},{"click":"role:button:Turn off"},{"expect":"css:.voice-bar","count":0}]'
done
```
