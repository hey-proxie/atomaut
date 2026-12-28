The board stops a check for showing no progress, not for running longer than usual: only when it has run over 10 minutes, over 1.5 times its longest healthy run (the GitHub plugin looks in at most the 25 longest of the newest 100 successful runs), and no step of it has finished in the last 5 minutes or its steps cannot be read. The card names what it went by (HEY-548).

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/overrun/overrun-pool.test.ts src/ticket-mode/overrun/overrun-progress.test.ts src/ticket-mode/overrun/overrun-step.test.ts plugins/github/workflow-runs/check-progress.test.ts plugins/github/workflow-runs/usual-durations.test.ts
```
