HEY-640 step 3 of 3: the journeys command also runs the board's page tests for queueing, feedback and settings, and one scenario takes a ticket from the queue to its closure. Without Chromium or the UI's packages those three journeys read skipped.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/journeys src/ticket-mode/fault-injection
node scripts/trials/fault-injection.ts
node scripts/journeys/run.ts
bash -c 'node scripts/journeys/run.ts --only J-RECOVER-05 --fault J-RECOVER-05; test $? -eq 1'
node scripts/journeys/run.ts --only J-RECOVER-05
```
