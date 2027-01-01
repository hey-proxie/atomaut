HEY-660 step 1 of 2: a burst script that makes a check-in's ten calls happen at once from another machine and times each one, and the section of `docs/board-thread-holds.md` that says where the late check-ins of 1 January came from. Nothing the board runs changes. The end-to-end cases run on Linux.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/loop-holds/check-in-burst.test.ts src/ticket-mode/loop-holds/check-in-burst.e2e.test.ts src/ticket-mode/loop-holds/check-in-burst-inspector.e2e.test.ts
```
