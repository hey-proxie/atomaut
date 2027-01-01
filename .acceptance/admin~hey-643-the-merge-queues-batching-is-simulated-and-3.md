`node scripts/trials/merge-batch.ts shadow` replays the recorded queue one change at a time and in groups of up to three, and `docs/merge-batching.md` names where a live batch would connect. It only reads. Nothing that ships imports it.

Acceptance:
```bash
npx tsc --noEmit -p .
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/merge-batch/shadow.test.ts src/merge-batch/merge-batch-command.test.ts src/merge-batch/scenarios.test.ts src/merge-batch/landing.test.ts src/merge-batch/isolation.test.ts src/ticket-port/ticket-port.test.ts
```
