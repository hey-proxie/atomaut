The board keeps no connection to the metrics store between sends, so a store that closes an idle one as the next send begins loses no figures or counts, and nothing is logged. A store that is down is still one logged error (HEY-507).

Acceptance:

```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/failure-alerts/remote-write.test.ts src/ticket-mode/failure-alerts/sweep.test.ts src/ticket-mode/board-figures/publish.test.ts
```
