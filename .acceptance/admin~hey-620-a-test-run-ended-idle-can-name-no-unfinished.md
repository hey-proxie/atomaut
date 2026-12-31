HEY-620, step 2 of 2: atomaut takes `@hey-proxie/toolchain` 0.21.1, whose reporter names a file whose worker an ending signal killed, and the slot's idle-end test covers that order again. The new case fails with 0.21.0.

The block runs the three real idle ends (worker outlives SIGTERM, worker dies first, under `check:changed`) and the two-project `ui` run.

Acceptance:
```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/packaging/suite-slots/suite-slot-idle-verdict.e2e.test.ts
pnpm --dir ui exec rstest run --config rstest.config.ts test/unfinished-files
```
