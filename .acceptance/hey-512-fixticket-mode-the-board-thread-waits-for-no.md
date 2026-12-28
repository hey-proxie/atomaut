HEY-512: the board's thread waits for no outcome file while a disk is busy, and the checkpoint thread no longer makes a commit force the disk about once a second.

The outcome files of ended and parked runs are read and written with `node:fs/promises`. The checkpoint thread checkpoints only a log of 16,384 pages.

The block runs the typecheck, then the sweep's tests (200 ended runs read no file the second time, two sweeps at once), the FIFO read, the start that waits for a write, the parked-run watch and the checkpoint thread.

Acceptance:
```bash
npm run typecheck
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pull-merges src/ticket-mode/pool-watch/parked-runs.test.ts src/ticket-mode/pool-start/outcome-write-wait.test.ts src/ticket-mode/queue-store/checkpoint-thread.test.ts
```
