---
"atomaut": patch
---

`node scripts/journeys/run.ts` also runs the board's page tests for queueing, feedback and settings (listed as skipped, with the reason, without the UI's packages or Chromium), and the fault-injection command has a `queue-to-closure` scenario. Nothing a running board does has changed.
