A decision or feedback round dropped because its pull request merged is listed as `round-not-done` and filed as a ticket (HEY-305, step 3 of 3).

`dropped-rounds/detect.test.ts` replays #2603's drop at 23:40 on 2026-12-22. `pool-round-pulls.test.ts` covers the start that finds the merge completed the ticket.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/dropped-rounds/detect.test.ts src/ticket-mode/dropped-rounds/watch.test.ts src/ticket-mode/pool-round-pulls.test.ts src/ticket-mode/pool-settled-drop.test.ts src/mcp/attention/lanes.test.ts
```
