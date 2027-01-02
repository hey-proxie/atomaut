A break check tries at most 15 faults where a project sets no number, and the worker's brief asks for the whole check once.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/break-check/faults/most-faults.test.ts src/ticket-mode/brief-text/worker-rules/break-check-rule.test.ts
```

Mutation: set `DEFAULT_MOST` back to 60, and the two tests of a checkout that sets nothing fail; drop the sentence "Run the whole check once", and the test of that rule fails.

Consumer-declaration: none -- no host file key or contract changes.
