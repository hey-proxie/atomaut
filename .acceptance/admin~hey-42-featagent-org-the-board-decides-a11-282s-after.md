The board decides A11-282's After-merge check from its own readings: a new windowed spec, `loop-hour`, takes A11-282#1 on by data, and closes it passed or failed once an hour with a run live in every minute has passed, quoting the board's highest 1-hour event-loop p99 and each sidebar page's slowest read p99. A page nobody opened is unmeasured, and an unmeasured hour is never a pass. `agent-org ticket:checks <KEY>` prints the verdict without the board key.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/after-merge/loop-hour.test.ts src/ticket-mode/after-merge/adopted.test.ts src/ticket-mode/after-merge/observe-loop-hour.test.ts src/ticket-mode/checks-command.test.ts src/ticket-mode/loop-minutes.test.ts src/ticket-mode/after-merge/plan-section.test.ts
pnpm --dir ui install --frozen-lockfile --ignore-scripts >/dev/null
pnpm --dir ui exec rstest run --config rstest.config.ts src/shell/sidebar-reads.test.tsx
```

Consumer-declaration: none -- nothing a consumer sets changes.
