`check:changed` records no pass of a run that a test guard refused (HEY-461). The spawn limit, the private-TMPDIR check and the live-host sentinel fail a run from a globalSetup teardown, which rstest's report does not hold, so when another file failed in the same run the refused file was recorded as passed and skipped next time. Each guard now leaves a mark beside the report, and `didSaveRun` adds no pass from a marked run. `RECORD_FORMAT` is 2, so the first run in each checkout reuses nothing.

Acceptance:
```bash
ATOMAUT_SPAWN_LIMIT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/test-host/run-refusal.test.ts src/packaging/check-changed/check-changed-reuse.test.ts src/packaging/check-changed/check-changed-selection.test.ts src/test-host/test-spawn-limit.e2e.test.ts src/test-host/private-temporary.e2e.test.ts src/test-host/test-host.e2e.test.ts
```

Mutation: in `scripts/test-reuse.ts` drop `!isRefused &&` from `didSaveRun`, and "a run in which a file failed and a guard refused the run records none of its passes" fails.
