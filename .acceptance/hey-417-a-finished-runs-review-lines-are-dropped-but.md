A review ask is marked only once its round is queued, so a watch that drops the lines asks again (HEY-417).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool-watch/pool-watch-dropped-ask.test.ts src/ticket-mode/paperwork/gate.test.ts src/ticket-mode/review-blocks/review-blocks.test.ts
```
