HEY-641 step 4 of 4: the board selects a hard ticket, runs the competition stage and starts the ordinary run from the winner. Off unless `tickets.competitive` is enabled. Fixtures and fakes only: no model, tracker or code host.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/competition
node scripts/trials/competition.ts
```
