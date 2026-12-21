`npm run check:changed` runs lint and typecheck as child processes while the tests run (`scripts/check-stages.ts`, HEY-232), prints each stage's output afterwards in the order lint, typecheck, tests with the stage's time in its heading, and appends one line per executed run to `check-changed.log` in the suite-slot directory. Every stage still runs whatever another does, every failed stage is named, and the exit code and the stamp are unchanged.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/packaging/check-changed-stages.test.ts src/lib/check-stamp.test.ts
```

Mutation: make `runIn` in `scripts/check-stages.ts` await each child stage before it runs the next stage, and the test "lint, typecheck and tests run side by side" fails on its 2.5 s bound.

Consumer-declaration: none -- no host file key or contract changes. `check-changed.log` is a new file beside `runs.log` in the slot directory; nothing reads it yet.
