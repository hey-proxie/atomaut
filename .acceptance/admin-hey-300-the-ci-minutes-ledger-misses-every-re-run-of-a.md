# The CI minutes ledger counts each attempt of a workflow run once (HEY-300)

A later attempt of a settled run now adds its new jobs to `ci-days.json`; the jobs of earlier attempts are not added again.

Acceptance:

```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/ci-spend/ledger.test.ts src/ticket-mode/ci-spend/ledger-sweep.test.ts
```
