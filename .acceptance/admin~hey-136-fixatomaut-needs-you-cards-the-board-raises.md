HEY-136: every Needs-you card says which escalation item it is, or that it is off the list, the board's own stops included. `boardStopReason` (`src/ticket-mode/escalation.ts`) adds the words where a card and a `needs-you` event are read; stored notes stay as written. A tracker write that gave up on network errors is no longer `access`.

The first command drives each board stop through its own queue transition or the pool fixture, and checks the card line and the logged reason; every case of it that expects a label fails on `main`. The second covers the two write-failure branches.

Acceptance:
```bash
npm run typecheck && npm run lint
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/board-stop-reasons.test.ts src/ticket-mode/pool-write-retry.test.ts
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/run-log.test.ts src/ticket-mode/board-view.test.ts src/ticket-mode/board-view/stale-block.test.ts src/ticket-mode/pool-decision-verdict.test.ts
```
