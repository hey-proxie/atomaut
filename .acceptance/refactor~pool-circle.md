Sixty-three files of the pool imported each other in a circle, and no longer do. Files such as `pool-settle.ts`, `pool-resume.ts` and `pool-reviewers.ts` passed on 50 names that other files declare, and parts of each imported those names back through it. They pass on none now, and each file imports a name from the file that declares it.

Two more ties held the last seven files together. `resume-menu.ts` and `restart-wake.ts` imported the type `PoolContext` in a way that also loads the file, and import only the type now. The four small functions that keep a run's idle clock moved from `idle-resume.ts` to `idle-clock.ts`, unchanged.

No function changed.

The end-to-end test of the herdr restart check looked for one import line that held two names. They come from two files now, so it looks for two lines.

Acceptance:

```bash
set -euo pipefail
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts plugins/atomic-reviewer/claim-wait-sweep.test.ts src/ticket-mode/board-server/herdr-async-sites.test.ts src/ticket-mode/brief-text/plan-step/judged-step-brief.test.ts src/ticket-mode/claude-account/allowance.test.ts src/ticket-mode/outcomes/review-end.test.ts src/ticket-mode/pane-screen/pane-input-route.test.ts src/ticket-mode/pool-checks/pool-cancelled-gate.test.ts src/ticket-mode/pool-resume/pool-resume-owed-reviewers.test.ts src/ticket-mode/pool-resume/pool-resume-owed.test.ts src/ticket-mode/pool-resume/pool-resume.test.ts src/ticket-mode/pool-resume/restart-wake.test.ts src/ticket-mode/pool-resume/resume-menu.test.ts src/ticket-mode/pool-reviewers/pool-rereview-unposted.test.ts src/ticket-mode/pool-reviewers/pool-reviewers.test.ts src/ticket-mode/pool-settle/pool-settle-heads.test.ts src/ticket-mode/pool-settle/pool-settle-no-complete.test.ts src/ticket-mode/pool/idle-runs/pool-dead-background.test.ts src/ticket-mode/pool/idle-runs/pool-idle-transcript.test.ts src/ticket-mode/pool/plans/planned-again.test.ts src/ticket-mode/pool/reviewers/pool-review-closing.test.ts src/ticket-mode/pool/reviewers/pool-review-start.test.ts src/ticket-mode/pool/reviewers/pool-reviewer-slow-verdict.test.ts src/ticket-mode/pool/reviewers/verdict-repost-and-retries.test.ts src/ticket-mode/pool/standoff/pool-standoff-rebase.test.ts src/ticket-mode/pool/terminals/pool-claude-login.test.ts src/ticket-mode/pool/terminals/pool-send-async.test.ts src/ticket-mode/pr-state-machine/pr-state-machine-settle.test.ts src/ticket-mode/repo-moves/apply.test.ts src/ticket-mode/review-blocks/review-blocks.test.ts src/ticket-mode/unreviewed-greens/sweep.test.ts
```
