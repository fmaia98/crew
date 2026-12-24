# Review page

A session with a pull request has **Review** next to its PR link. The page
reads the PR as a story (chapters, most important first, code folded) next to
how it was built (the session's moments under the same chapters), with checks,
review and threads on the right. A small model writes the story (here the
fake Codex, through `YARD_REVIEW_CODEX_MODEL=fake-fast`); the fake gh answers
`gh pr diff` with the edit session's change plus a test file. Ask why and
Comment send prompts to the session; Merge and Approve go through gh.

The default view must stay short: chapter rows with a title and a diffstat,
no paragraphs, actions on hover.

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

### review-opens-from-the-session-header

The story replaces the folder grouping once written, tests last.

```sh
yv drive 'session:{{sid_edit}}' --steps '[{"click":"role:button:Review pull request #4242"},{"expect":{"css":".rv-head h1","hasText":"TEST-fix the greeting"},"timeout":15000},{"expect":{"css":".rv-ch-title","hasText":"Add the greeting function"},"timeout":20000},{"eval":"[...document.querySelectorAll(\".rv-ch-title\")].map(e => e.textContent)","equals":["Add the greeting function","Greeting tests"]},{"expect":{"css":".rv-summary","hasText":"second greeting"}},{"eval":"document.documentElement.scrollWidth <= document.documentElement.clientWidth","equals":true},{"shot":"review-default"}]'
```

### a-chapter-opens-to-its-why-and-code

Viewports: desktop

```sh
yv drive 'session:{{sid_edit}}' --viewport desktop --steps '[{"click":"role:button:Review pull request #4242"},{"click":{"css":".rv-ch-toggle","hasText":"Add the greeting function"},"timeout":20000},{"expect":{"css":".rv-why","hasText":"second step"}},{"expect":{"css":".rv-code .ln.add","hasText":"fn added() {}"}},{"click":"css:.rv-chip"},{"expect":{"css":".rv-tl-row.open","hasText":"TEST-fix"}},{"expect":{"css":".rv-excerpt","hasText":"TEST-fix the greeting"}},{"shot":"review-cite"}]'
```

### build-order-and-keys

Viewports: desktop

```sh
yv drive 'session:{{sid_edit}}' --viewport desktop --steps '[{"click":"role:button:Review pull request #4242"},{"expect":{"css":".rv-ch-title","hasText":"Add the greeting function"},"timeout":20000},{"press":"t"},{"expect":"css:.rv-chapters.order-build"},{"expect":{"css":".rv-steps","hasText":"TEST-fix"}},{"shot":"review-build-order"},{"press":"t"},{"expect":"css:.rv-chapters.order-story"}]'
```

### ask-why-goes-to-the-session-and-the-answer-shows-in-place

Viewports: desktop

```sh
yv drive 'session:{{sid_edit}}' --viewport desktop --steps '[{"click":"role:button:Review pull request #4242"},{"hover":{"css":".rv-ch-row","hasText":"Add the greeting function"},"timeout":20000},{"click":{"css":".rv-ch-row:has(.rv-ch-title:text(\"Add the greeting function\")) .rv-actions button","hasText":"Ask why"}},{"fill":"css:.rv-composer textarea","value":"Why a second function?"},{"click":{"css":".rv-composer .btn-primary","hasText":"Ask"}},{"expect":{"css":".rv-thread .agent","hasText":"Echo"},"timeout":15000},{"shot":"review-ask"}]'
```

### comments-queue-then-go-together

Viewports: both

```sh
yv drive 'session:{{sid_edit}}' --steps '[{"click":"role:button:Review pull request #4242"},{"click":{"css":".rv-ch-toggle","hasText":"Add the greeting function"},"timeout":20000},{"click":{"css":".rv-ch-row:has(.rv-ch-title:text(\"Add the greeting function\")) .rv-actions button","hasText":"Ask why"}},{"press":"Escape"},{"hover":{"css":".rv-code .ln.add","hasText":"fn added"}},{"click":"role:button:Comment on this line"},{"fill":"css:.rv-composer textarea","value":"Name it added_greeting"},{"click":"role:button:Queue"},{"expect":{"css":".rv-tray","hasText":"1 queued"}},{"click":"role:button:Send to session"},{"expect":{"css":".rv-thread .agent","hasText":"Echo"},"timeout":15000},{"expect":"css:.rv-tray","count":0},{"shot":"review-comment-sent"}]'
```

### the-history-sheet-on-a-phone

Viewports: mobile

```sh
yv drive 'session:{{sid_edit}}' --viewport mobile --steps '[{"click":"role:button:Review pull request #4242"},{"expect":{"css":".rv-ch-title","hasText":"Add the greeting function"},"timeout":20000},{"click":"role:button:History"},{"expect":{"css":".rv-sheet .rv-tl-row","hasText":"TEST-fix"}},{"shot":"review-sheet"}]'
```

### merge-asks-first-then-merges

Viewports: desktop

```sh
yv drive 'session:{{sid_edit}}' --viewport desktop --steps '[{"click":"role:button:Review pull request #4242"},{"click":{"css":".rv-rail .btn-primary","hasText":"Merge"},"timeout":20000},{"expect":{"css":".rv-confirm","hasText":"Squash and merge #4242?"}},{"click":{"css":".rv-confirm .btn-primary","hasText":"Merge"}},{"expect":{"css":".rv-rail","hasText":"Merged"},"timeout":15000},{"shot":"review-merged"}]'
```

## Gotchas

- Merge changes the fake PR for the rest of the run (`gh-pr.json` says MERGED), so it is the last recipe.
- The story is written once per PR head and saved in `$YARD_DATA_DIR/reviews/`; a second run in the same iso reads it back instead of asking the fake Codex.
