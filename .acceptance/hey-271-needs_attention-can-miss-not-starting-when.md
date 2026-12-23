`needs_attention` lists `not-starting` for a stall in starting that comes and goes (HEY-271): a run could start, a slot is free, nothing has started for more than 20 minutes, and queued runs could start for more than 20 minutes in all since the last start. `/api/health` serves that total as `figures.runs.startableInAllMs`.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/mcp/attention/not-starting-flap.test.ts src/mcp/needs-attention.test.ts src/mcp/board-holds.test.ts src/ticket-mode/fill-log.test.ts src/ticket-mode/pool-figures.test.ts src/ticket-mode/watchdog.test.ts src/ticket-mode/span-record/stalls.test.ts
```

Mutation: in `FillLog.startable` (`src/ticket-mode/fill-log.ts`), keep `startableEndedMs` as it was when a stretch ends, and "HEY-271: startable stretches add up, the time between them does not count, and a start sets the total to 0" fails.
