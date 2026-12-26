A decision held on a parked run stays listed as one `round-not-done` signal when the run is dismissed before its pull request merges. 7c91098bdc (HEY-348) made this so, and this change pins it. It also keeps that item's target when the merged-pull pass logs the merge after the dismissal, because the run was dismissed while the code host was being asked.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/dropped-rounds/held.test.ts
```

Mutation: log the `dismissed` event in `dismiss` (`src/ticket-mode/queue/queue-entries-and-outcomes.ts`) without its `left` field and both `HEY-379` cases fail; make `walked` (`src/ticket-mode/queue/held-decisions.ts`) read a `merged` event after `left` as before, and the second one fails.

Consumer-declaration: none -- no host file key or contract changes.
