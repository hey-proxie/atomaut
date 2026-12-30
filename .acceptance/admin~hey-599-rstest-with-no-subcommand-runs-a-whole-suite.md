`rstest`, `rstest <folder>`, `rstest --coverage` and `rstest --config <file> run` now count as `rstest run` does: they ask for a lease, and a suite among them is marked as one. A run of 1 to 4 named test files without `run` is no suite. A watching run and `list` ask for none.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/suite-slots/named-files.test.ts src/suite-slots/leased-start.test.ts src/ticket-mode/jobserver/budget-command-suite.test.ts src/packaging/suite-slots/leased-run.e2e.test.ts
```
