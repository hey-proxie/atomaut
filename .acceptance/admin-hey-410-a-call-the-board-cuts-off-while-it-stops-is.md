A call the board cuts off while it stops is no longer logged as a missing program or a failed read: only `ENOENT` says a program is missing, a stopping board's loops start no new outside call, and what it logs ends ` level=info`. (HEY-410)

Acceptance:

```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts plugins/tailscale/tailnet.test.ts plugins/tailscale/exposure.test.ts plugins/tailscale/checks.test.ts plugins/tailscale/onboard.test.ts plugins/atomic-reviewer/index.test.ts src/install/time-limit.test.ts src/ticket-mode/pool/board-stop.test.ts src/ticket-mode/pool/pool-exposure.test.ts src/ticket-mode/release-runs/sweep.test.ts src/ticket-mode/workflow-startups/sweep.test.ts src/ticket-mode/scheduled-runs/sweep.test.ts src/ticket-mode/ticketless-pulls/sweep.test.ts src/ticket-mode/pool-reviewers/pool-approval-coverage.test.ts src/ticket-mode/board-signals/board-signals.test.ts src/ticket-mode/server/feedback-sweeps.test.ts
```
