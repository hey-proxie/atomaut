The reader of what a merged pull request left (HEY-656) passes over break-check tables: those under a "Break check" heading, and any table with a column of faults.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/sibling-results/reasons.test.ts
```

Mutation: drop `break[- ]check` from `LEFT_OUT`, and the two tests of a table under its heading fail; make `FAULT_COLUMN` match nothing, and the two tests of a table with a column of faults fail.

Consumer-declaration: none -- no host file key or contract changes.
