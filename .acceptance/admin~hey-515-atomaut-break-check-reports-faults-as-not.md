`atomaut break-check` with a selector tries each fault against the test files the change adds or changes before any other, then the near ones and the test named after the source beside it, then the rest. A row cut short says how many of the change's test files gave no verdict.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/break-check/trials.test.ts src/break-check/table.test.ts src/break-check/break-check-changed-tests.e2e.test.ts src/break-check/break-check-changed-tests-own-faults.e2e.test.ts
```

Mutation: in `batchesOf` (`src/break-check/trials.ts`), remove the group of changed tests, and the two `break-check-changed-tests*` files fail.
