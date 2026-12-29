A transcript line that is not JSON is skipped, not fatal: the round's or review's outcome record is written from the other lines, says how many were skipped, and says its total is a lower bound when a skipped line could have held usage.

Acceptance:
```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/outcomes/round-tokens.test.ts src/ticket-mode/outcomes/review-end.test.ts src/ticket-mode/outcomes/rollup.test.ts src/ticket-mode/outcomes/outcome-record.test.ts src/readings/wakes-per-row.test.ts src/run-eval/pre-review-bar.test.ts
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool/pool.test.ts
```
