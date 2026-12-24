# Architecture boards

## Setup

```sh
yv iso up
mkdir -p "$(v work)/TEST-board"
yv api '{"op":"session.create","cwd":"{{work}}/TEST-board","engine":"codex","model":"fake-fast","effort":"low","text":"Draw Crew architecture [draw-crew-board]"}' --wait '{"op":"event","event":{"type":"artifact","artifact":{"kind":"board","revision":1}}}' --save sid=sessionId,board=event.artifact.id
```

## Cleanup

```sh
yv iso down
```

## Recipes

### fit-group-frame

Viewports: both

The initial fitted drawing and reset zoom include the Harnesses frame with padding.

```sh
yv drive 'session:{{sid}}' --steps '[{"click":"role:button:Open Crew architecture"},{"expect":"css:.board-surface .board-group path"},{"shot":"fitted-sketch"},{"eval":"(() => { const surface = document.querySelector(\".board-surface\").getBoundingClientRect(); const frame = document.querySelector(\".board-surface .board-group path\").getBoundingClientRect(); return frame.left >= surface.left + 4 && frame.right <= surface.right - 4 && frame.top >= surface.top + 4 && frame.bottom <= surface.bottom - 4; })()","equals":true},{"click":"role:button:Zoom in"},{"click":"role:button:Reset zoom"},{"click":"role:button:Clean"},{"shot":"fitted-clean"},{"eval":"(() => { const surface = document.querySelector(\".board-surface\").getBoundingClientRect(); const frame = document.querySelector(\".board-surface .board-group rect\").getBoundingClientRect(); return frame.left >= surface.left + 4 && frame.right <= surface.right - 4 && frame.top >= surface.top + 4 && frame.bottom <= surface.bottom - 4; })()","equals":true}]' --out ".verify/evidence/board-fit"
```

### compact-tool-calls

Viewports: both

Create and update show a compact summary. The existing tool expansion keeps the original inputs.

```sh
yv api '{"op":"session.send","sessionId":"{{sid}}","text":"Add the build cache [update-crew-board {{board}}]"}' --wait '{"op":"event","event":{"type":"artifact","artifact":{"id":"{{board}}","revision":2}}}'
yv drive 'session:{{sid}}' --steps '[{"shot":"board-thread"},{"expect":"css:.fold-row","text":"Drew Crew architecture · 16 nodes"},{"expect":{"css":".fold-row","hasText":"Updated the board · 1 node edit"}},{"click":{"css":".fold-row","hasText":"Drew Crew architecture"}},{"expect":{"css":".tool-row","hasText":"16 nodes"}},{"expect":"role:button:Copy input","visible":false},{"click":{"css":".tool-row","hasText":"16 nodes"}},{"expect":"css:pre.tool-output","text":"Mac app (Tauri)"},{"shot":"board-call-input"},{"click":{"css":".tool-row","hasText":"16 nodes"}},{"click":{"css":".fold-row","hasText":"Updated the board"}},{"click":{"css":".tool-row","hasText":"1 node edit"}},{"expect":"css:pre.tool-output","text":"Build cache"}]' --out ".verify/evidence/board-calls"
```
