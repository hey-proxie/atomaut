The `/tmp` entry history (`tmp-entry-readings.jsonl`) is cut about once a day while the board runs, instead of being rewritten whole at every read once it spans 8 days (HEY-311). A cut still drops every line older than 8 days, the first read after a start still cuts, and the file now holds up to 9 days.

Acceptance:

```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/tmp-entry-readings.test.ts src/ticket-mode/host-alerts.test.ts
```
