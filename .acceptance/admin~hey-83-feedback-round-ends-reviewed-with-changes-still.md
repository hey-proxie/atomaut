HEY-83: a feedback round that ends `reviewed` with the reviewer's block standing, no new push and no reply is Needs you, quoting the finding. A finding that has had two rounds starts no third. The round's brief tells the worker to raise a finding it cannot meet as a session ask, and a round waiting on one is left waiting.

The block runs typecheck and lint, then the tests this change adds or edits. The proof is two of them:

- `src/ticket-mode/pool-feedback-round-end.test.ts`: the pool over fakes. A round that ends with nothing pushed or replied is Needs you, logged and listed in `needs_attention`; one that pushed, replied or could not be read ends `reviewed`; the third round on one finding is not started; a round waiting on a session ask is not prompted or ended
- `src/ticket-mode/worker-files.test.ts`: the feedback round's brief carries the "raise it, do not end the round" instruction

Acceptance:
```bash
npm run typecheck && npm run lint
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool-feedback-round-end.test.ts src/ticket-mode/feedback-round-end.test.ts src/ticket-mode/queue/queue-finding-rounds.test.ts src/ticket-mode/worker-files.test.ts src/ticket-mode/pool-outcome-send-back.test.ts src/ticket-mode/pool.test.ts
```

Mutation: with the `answersFeedback(entry)` line of `settle()` in `src/ticket-mode/pool-settle.ts` removed, the four needs-you cases of `pool-feedback-round-end.test.ts` that end a round fail.
