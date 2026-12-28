A run whose pull request merged while it worked may end as `ready-pr`, its worker is told the wait is over, the next plan step is queued without waiting for the tracker's timer, and a ticket waiting for that step's branch is freed.

Acceptance:
```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/hook/merged-pull-stop.e2e.test.ts src/ticket-mode/paperwork/read.test.ts src/ticket-mode/pool/plans/merged-step-end.test.ts src/ticket-mode/pool/waiting/pool-wait-pulls.test.ts src/ticket-mode/queue/queue-part-finished.test.ts src/ticket-mode/queue/queue-step-release.test.ts src/ticket-mode/pool-tracker/merged-end-refresh.test.ts src/ticket-mode/pool-tracker/merged-end-record.test.ts src/ticket-mode/queue/queue-declarations-outcome.test.ts plugins/github/code-host/code-host.test.ts plugins/github/pulls/pull-snapshot.test.ts
```
