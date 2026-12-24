## What was wrong

<!-- What the user saw, why it is wrong, and how it was found (patrol area, recipe, report). For a feature: what it adds and why. -->

## What changed

<!-- The fix, in a few lines. Anything outside the claim is a separate PR. -->

## Before and after

<!-- Required on every PR; `tools/verify/yv pr visuals <pr>` checks it. No screen to show? `tools/verify/yv term --cmd "…"` draws a
     command and its output: the check failing before and passing after, the new CLI output, the tests.
     apps/web/ changes: before and after at mobile and desktop, labelled so in the alt text or the table.
     Zoom crops first (tools/verify/yv annotate), then full before/after pairs per viewport (mobile 390, desktop 1440).
     Images are verify-assets URLs from `tools/verify/yv assets push`; never commit screenshots to this branch.
     From a fork: drag the files into this description instead. -->

| | Before | After |
|---|---|---|
| Mobile | | |
| Desktop | | |

## Test plan

<!-- The regression test that failed before the fix, the commands run, the feature-map recipes run. -->

## Verification

<!-- Paste the `markdown` from `tools/verify/yv evidence publish <dir>`: the claim, the rules, the proofs and the bundle URL.
     The independent verifier fetches the bundle from that URL.
     Outside contributors: skip this section; the test plan is enough. -->
