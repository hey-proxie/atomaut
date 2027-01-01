The board sends what its own service, threads and garbage collection use and which programs it starts, shows them on "What holds us back", and logs about every ten minutes of profile where its main thread's time went. Step 1 of 3: it measures and mends nothing.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/board-use/board-use.test.ts src/ticket-mode/board-use/thread-time.test.ts src/ticket-mode/board-use/gc-time.test.ts src/ticket-mode/board-use/program-count.test.ts src/ticket-mode/board-use/busy-tally.test.ts
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/board-figures/board-use-figures.test.ts src/ticket-mode/board-figures/publish.test.ts src/ticket-mode/board-load/board-load.test.ts src/ticket-mode/loop-holds/watcher.test.ts src/plugins/programs/program-thread.test.ts src/monitoring/what-holds-us-back.test.ts
```
