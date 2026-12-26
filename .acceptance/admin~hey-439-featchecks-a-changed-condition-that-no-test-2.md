A worker's brief asks it to run `atomaut break-check` before it opens a pull request, and to put the result in the body (HEY-439, step 2 of 2).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/brief-text/break-check-rule.test.ts src/ticket-mode/worker-files/worker-brief.test.ts
```

Mutation: take `${BREAK_CHECK_RULE}` out of step 4 in `work-brief.ts`, and the HEY-439 test in `worker-brief.test.ts` fails.

Consumer-declaration: none -- no host file key or contract changes.
