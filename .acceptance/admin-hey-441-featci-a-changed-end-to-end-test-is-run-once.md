A pull request that adds or changes a `*.e2e.test.ts`, or a support file one loads, now runs those files normally, with every program the test ends ended a second late, and on one core beside a busy process (HEY-441, CI job `slow-core`, which `gate` needs). A file whose count of started programs differs by more than 2, or that fails only when slow, turns the check red.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/packaging/slow-core/ src/packaging/ci-workflow/
```

Mutation: in `scripts/slow-core/run.ts` set `SLOW_CORE_LATE_END` to `"0"` in every mode, and `a file whose count moves with speed and a file that fails only when slow are named with both readings` fails.
