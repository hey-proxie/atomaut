# A test run short of memory starts 4 workers, not 1 (HEY-552)

A wide run (a test suite under `atomaut budget run`) that is booked one job for lack of memory now has 4 workers, or its `--jobs` when that is less, wherever free memory holds the added ones. `check:changed` and both rstest configs start them, so the run uses the cores that come free while it runs.

Acceptance:

```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/jobserver/wide.test.ts src/packaging/check-changed/check-changed-workers.test.ts src/ticket-mode/jobserver/desk-wide.test.ts
```
