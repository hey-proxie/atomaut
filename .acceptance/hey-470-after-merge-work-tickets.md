# HEY-470: an After-merge check that needs work gets a ticket, not a verifier run

A plan gives a line that needs something made, switched, captured or deployed `Runner: ticket` with a `Ticket:` title, and a verifier run that meets one ends `needs-work`. The board files one ticket for each title among the open checks, queues it to be planned, and gives the check back to a verifier run when the ticket completes.

Acceptance:

```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/pool-tracker/pool-check-work.test.ts src/ticket-mode/after-merge/work.test.ts src/ticket-mode/after-merge/work-words.test.ts src/ticket-mode/after-merge/plan-section.test.ts src/ticket-mode/after-merge/verify.test.ts src/ticket-mode/after-merge/checks.test.ts src/ticket-mode/pool-tracker/pool-check-runs.test.ts src/ticket-mode/stop-hooks/hook-writer-stop.test.ts
```
