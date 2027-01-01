The scorecard gains completion without a person, active human minutes, time waiting for a reply and repeated escalations (HEY-636, step 2 of 4). The fixtures' totals are written out by hand in the tests.

Acceptance:

```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/scorecard/human-time.test.ts src/ticket-mode/scorecard/scorecard.test.ts src/ticket-mode/retro-figures/record.test.ts src/ticket-mode/retro-figures/figures.test.ts src/ticket-mode/retro-figures/route.test.ts src/ticket-mode/operator/sweep.test.ts src/ticket-mode/server/queue-run-actions.test.ts src/ticket-mode/queue/queue-finished-runs.test.ts
```
