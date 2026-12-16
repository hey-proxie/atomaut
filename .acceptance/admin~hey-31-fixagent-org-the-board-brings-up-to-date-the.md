The base-merge sweep has a second pass over the org's own open pull requests that no ticket holds (`pool-base-merge-unheld.ts`): it merges the base in, or says in the board's log why it did not.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool-base-merge.test.ts src/ticket-mode/pool-base-merge-unheld.test.ts src/ticket-mode/pool-cancelled-gate.test.ts
```

Mutation: in `watchKeptPulls` (`src/ticket-mode/pool-base-merge.ts`) remove the call to `sweepUnheldPulls`, and `HEY-31: a behind pull request no ticket holds is brought up to date` fails.
