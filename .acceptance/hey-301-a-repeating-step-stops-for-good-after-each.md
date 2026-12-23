The board queues the next pass of a repeating step (HEY-301): a merged pass, or one that merged nothing, is followed by the next one; a worker that says the loop is done moves the plan on; the third pass in a row with nothing merged asks a person; and `queue` on a finished pass starts the next one.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/queue/queue-next-pass.test.ts src/ticket-mode/pool-next-pass.test.ts src/ticket-mode/repeating-pass-text.test.ts src/ticket-mode/board-view/repeating-step.test.ts src/ticket-mode/queue/queue-partial-continue.test.ts
```

Consumer-declaration: none -- no host file or queue field changes meaning. The run log gains the requeue reason `next-pass`.
