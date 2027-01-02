# HEY-694, step 1 of 2: a round holds only the pull request it is for

A board round now records which of its run's open pull requests it spares, and the sweep does not hold those unless the round pushes to them. One the round is for, and not approved, is held once the round has lasted 3 minutes or as soon as it is approved.

Acceptance:

```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/merge-holds/round-replay.test.ts src/ticket-mode/merge-holds/round-reads.test.ts src/ticket-mode/merge-holds/sweep.test.ts src/ticket-mode/queue/rounds/round-scope.test.ts src/ticket-mode/queue/rounds/round-scope-sources.test.ts
```
