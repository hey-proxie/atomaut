A decision held on a parked run stays listed as one `round-not-done` signal when the run is dismissed before its pull request merges. 7c91098bdc (HEY-348) made this so; this change adds the test of that sequence and no source change.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/dropped-rounds/held.test.ts
```

Mutation: log the `dismissed` event in `dismiss` (`src/ticket-mode/queue/queue-entries-and-outcomes.ts`) without its `left` field and the `HEY-379` case fails.

Consumer-declaration: none -- no host file key or contract changes.
