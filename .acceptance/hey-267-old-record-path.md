The work gate reads lab job records only from `<stateDir>/lab-jobs`, the directory `atomaut state:path lab-jobs` prints. The second read of `~/.cache/a11ign/lab-jobs` and `legacyCacheEntryPath` are removed (HEY-267, step 2 of 2).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/work-gate/lab-job-orders.test.ts src/packaging/host-state-dir-wiring.test.ts src/packaging/state-dir-spelled.test.ts src/install/state-dir-migration.test.ts \
  && ! git grep -n 'legacyCacheEntryPath\|LEGACY_CACHE_STATE_DIR\|labJobRecordDirs' -- src
```

Mutation: in `src/work-gate/lab-job-orders.ts`, add `${process.env.HOME}/.cache/a11ign/lab-jobs` to the default `dirs`, and "HEY-267: the old cache path is no longer read" fails.
