`node scripts/trials/merge-batch.ts simulate` prints how a queue testing up to three changes together decides on named cases. Only a commit that passed as itself lands in it. It is a simulation: nothing that ships imports it.

Acceptance:
```bash
npx tsc --noEmit -p .
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/merge-batch/scenarios.test.ts src/merge-batch/landing.test.ts src/merge-batch/merge-batch-command.test.ts src/merge-batch/isolation.test.ts
node scripts/trials/merge-batch.ts simulate
```
