The check that a page of the board draws within 1 s over SSH no longer reads a clock (HEY-366): a table of each page's rounds of reads is held against the real pages in the UI and against the real board, and the time over a slow link is computed from the rounds and the bytes. A slow machine no longer fails it; an added round trip, a read 3 times heavier or a read that waits for the tracker does.

Acceptance:
```bash
A11Y_RSTEST_FULL_REPORT=1 pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/page-timing.test.ts src/ticket-mode/queue-view.test.ts
pnpm --dir ui exec rstest run --config rstest.config.ts --project components src/shell/page-reads.test.tsx src/shell/sidebar-reads.test.tsx
```
