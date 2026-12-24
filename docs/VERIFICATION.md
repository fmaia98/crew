# Verification and agent PRs

How agents find, fix, prove and land changes to Crew without someone
reading every diff. Based on the
[agent verification playbook](https://gist.github.com/giovaniif/fce3a9b4d0a510ddc827a6ed7f5899d7).
Set up 2026-11-15.

| Piece | Where | State |
|---|---|---|
| Verification CLI | `tools/verify/yv` (`tools/verify/src`) | built: doctor, build, iso, api, state, shot, drive, map, evidence, design-check, annotate, assets, pr, land, notify, loop, selftest |
| Verification skill | `.agents/skills/verify/SKILL.md` | written |
| Feature map | `tools/verify/features/*.md` | 17 areas, 71 recipes: 61 pass, 6 manual, 4 fail on known product bugs (mobile layout, terminal replay after reload) |
| Evidence bundle | `tools/verify/yv evidence` | the proof bar from the playbook, enforced by `evidence verify` |
| Visual evidence | `tools/verify/yv pr visuals`, `tools/verify/yv term`, `.github/workflows/visual-evidence.yml` | every PR shows an image or video; `apps/web/` changes show before and after at both viewports |
| Land gate | `tools/verify/yv land`, `tools/verify/land.json` | **live** for every category: merges PRs it finds landable (PASS or PASS+NOTES) |
| Verifier | `.agents/skills/verifier/SKILL.md`, `loop run verify --pr N` | a fresh session that knows only the PR URL: a run of the manual automation `Loop verify`, on the Automations page |
| Babysitting | `.agents/skills/babysit/SKILL.md`, `tools/verify/yv pr …` | written |
| Patrol / maintenance / weekly review | `.agents/skills/{patrol,map-maintenance,weekly-review}`, `tools/verify/loops/` | yardd automations `Loop patrol`/`maintain`/`review` on the live yardd (`tools/verify/yv loop automations --apply`); runs show on the Automations page |
| CI | `.github/workflows/ci.yml` | rules, yardd, ui, sidecar, verify (unit tests + a real Chromium round trip) |
| Security | `.github/workflows/security.yml` | OSV scan for vulnerable packages a pull request adds, CodeQL on Rust, TypeScript and the workflows |
| Review bot | `cubic.yaml` | cubic, free on public repositories, on every pull request. It only comments, and reads this file from `main` only |

## State on 2026-11-15

- Timers enabled on the server (`systemctl --user list-timers 'crew-loop*'`).
  Since 2026-11-16 only the tidy timer is left: the scheduled loops are
  automations (`tools/verify/yv loop status` shows their next and last run).
- Every loop runs on Claude Opus 5.5, skipped above 70% of the 5-hour window
  or 80% of the week.
- The land gate is live: the verifier posts PASS or PASS+NOTES, then runs
  `land merge`, which merges when every rule holds. Self-or-CI and
  irreversible changes still go to the owner.
- PR #2 (reply to a part of an agent's answer, the owner's feature request)
  went through the whole loop unattended: evidence, a PASS+NOTES verdict, the
  gate merged it 13 s later, and the post-merge watch came back green.
- PR #1 (terminal scrollback garbled after a reload) got a FAIL from its
  verifier, which found the first fix incomplete; the second round attaches
  only after the first fit, with the verifier's repro as a recipe.
- Open product gap: no layout below ~700 px (layout/mobile-* recipes fail).

## The isolated app

`tools/verify/yv iso up` builds yardd and the UI from the checkout (only when
stale), starts yardd on a free loopback port with a throwaway data dir and
HOME, the scripted engines from `apps/daemon/tests/fake-codex`, a fake `gh`
that answers one canned PR and a fake `ssh` that never connects. The agent's
inherited `YARD_*` settings (it usually runs inside a Crew session) are
scrubbed. `iso seed` adds a `TEST-demo-app` repository and one session per
scripted behaviour. Nothing touches the live yardd on 47717, `~/.yard`, or a
real model.

## What a patrol PR looks like

1. A claim: what the user saw and why it is wrong.
2. A base repro (screenshots, drive output with errors), the regression test
   failing on the test-only commit, then the fix.
3. Head proofs at mobile (390×844) and desktop (1440×900), the test suites,
   the design check, `evidence verify` passing, all published to the
   `verify-assets` branch and summarised in the PR body.
4. An independent verifier's verdict comment (`<!-- land:verdict … -->`) on the head SHA.
5. `tools/verify/yv land check` (blockers: draft, stale or missing verdict, checks,
   threads, merge state, missing visual evidence, irreversible effects, self-or-CI changes, unscanned
   files, removed recipes; guards: deploys, last deploy failed, time since
   the last merge, landing hours 08:00-22:00 São Paulo).
6. The verifier runs `tools/verify/yv land merge`: a landable PR is squash-merged,
   pinned to its head. `land watch` checks the workflows on the merge commit
   and opens a revert PR on a regression (a job that failed or timed out; a run whose jobs never got a runner is re-run instead). You can still reply `no …` on any
   PR (closed, never re-proposed) or `merge` on one the gate blocked. Pings
   reach you as Crew notifications (`tools/verify/yv notify`), because GitHub does not notify you of comments
   from your own account, which the agents post as.

## Staying live

The weekly review compares every decision with what happened afterwards
(reverts, follow-up changes, your objections). A false accept is a reason to
take its category out of `liveCategories` in `tools/verify/land.json` until a rule
covers it.

## Known limits

- Agents and the owner share one GitHub account. Agent comments carry
  `<!-- yv:agent -->`; a bare "merge" from that account counts as the owner's.
  A bot account or GitHub App would make this airtight.
- cubic advises: the land gate never waits for its approval, because the
  verifier's verdict is the review (`approval.verdictCounts`). Its unresolved
  threads and a change request on the current head do hold the gate. It reviews
  each push by itself; `@cubic-dev-ai review` asks again.
- Branch protection on `main` requires every check that runs on every PR:
  `rules`, `yardd`, `ui`, `sidecar`, `verify`, `visual-evidence`,
  `dependencies / osv-scan`, the three `codeql` jobs and `CodeQL`. The image,
  Linux package, Mac and iOS builds run only when their files change, so they
  are not in the list: GitHub would wait forever for one that never starts.
  Look at them before a hand merge. Renaming a required job blocks every PR
  until the list is updated too.
- Not driven by the CLI (marked manual in the map): the Finder dialog, real
  SSH hosts and the remote installer, paste and OS drag-and-drop, terminal
  selection, real Claude turns.
