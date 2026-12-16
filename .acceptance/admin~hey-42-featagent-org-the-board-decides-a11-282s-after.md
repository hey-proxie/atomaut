The board decides A11-282's After-merge check from its own readings: a new windowed spec, `loop-hour`, takes A11-282#1 on by data, and closes it passed or failed once an hour with a run live in every minute has passed, quoting the board's highest 1-hour event-loop p99 and each sidebar page's slowest read p99. A page nobody opened is unmeasured, and an unmeasured hour is never a pass. `agent-org ticket:checks <KEY>` prints the verdict without the board key.

The table of each sidebar page's reads is held to what the pages send by `ui/src/shell/sidebar-reads.test.tsx`, which CI's UI job runs (`pnpm ui:test`).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/after-merge/loop-hour.test.ts src/ticket-mode/after-merge/adopted.test.ts src/ticket-mode/after-merge/observe-loop-hour.test.ts src/ticket-mode/checks-command.test.ts src/ticket-mode/loop-minutes.test.ts src/install/doctor-loop.test.ts src/ticket-mode/after-merge/plan-section.test.ts
```

Consumer-declaration: none -- nothing a consumer sets changes.
