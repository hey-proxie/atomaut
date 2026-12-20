The gate reads lab job records from `~/.cache/a11ign/lab-jobs`, where the lab's `run-job.yml` writes them, as well as from `stateEntryPath("lab-jobs")`, so a host with a `stateDir` (or one that took the cache-directory rename) wakes the row's holder on a finished lab job (HEY-213).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/work-gate/lab-job-orders.test.ts src/packaging/state-dir-spelled.test.ts src/packaging/host-state-dir-wiring.test.ts
```

Mutation: reduce `labJobRecordDirs()` to `[labJobRecordDir()]`, and the first two HEY-213 tests fail.
