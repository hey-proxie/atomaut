The board reports a scheduled workflow that fails on a default branch, which turns no pull request red: once an hour it lists each repository's scheduled runs, lists one `scheduled-run-failed` item for each red workflow, asks for one fix ticket, and clears both when a later run passes (HEY-342).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/scheduled-runs/sweep.test.ts src/ticket-mode/scheduled-runs/fix-request.test.ts plugins/github/workflow-runs.test.ts
```

Mutation: in `src/ticket-mode/scheduled-runs/sweep.ts` make `recordOf` ignore `READ_EVERY_MS` and always list, and the "listed once an hour" test fails.

Consumer-declaration: none -- the code host contract's minor only adds an optional argument, so no declaration changes.
