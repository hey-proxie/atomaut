A review cut off by a herdr or host restart now starts again in the restart pass, although its restored pane reads as working: a reviewer started before herdr is judged by that time, not by the screen. One whose verdict is posted, one that said it can give none, and one started after herdr are left alone. A reviewer whose turn ends with no verdict file now gets a fresh reviewer within a minute, once for each head, instead of one prompt (HEY-550).

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/reviewer-after-restart/restart-reviewers.test.ts src/ticket-mode/pool-resume/pool-resume-reviewers.test.ts plugins/atomic-reviewer/restored-pane.test.ts plugins/atomic-reviewer/stalled.test.ts src/ticket-mode/reviewer-stall/first-attempt.test.ts src/ticket-mode/pool/reviewers/verdict-repost-and-retries.test.ts
```
