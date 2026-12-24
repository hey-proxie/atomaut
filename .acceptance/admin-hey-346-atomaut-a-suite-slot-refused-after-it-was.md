# A refused suite slot stops the test run (HEY-346)

When `ionice` fails, the slot's holder is ended and `ATOMAUT_SUITE_SLOT` stays unset, so the second load of the rstest config is refused again and the run exits 1 with the refusal. It used to run green at normal I/O priority.

Acceptance:

```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/packaging/suite-slot-refused.test.ts src/packaging/suite-slot-hold.test.ts src/packaging/suite-slot-signal.test.ts src/packaging/suite-slot-waiting.test.ts src/packaging/suite-slot-ceiling.test.ts src/packaging/suite-slots.test.ts
```
