The board logs each wake prompt it sends for a declared wait as a `wake` event in the run's log (HEY-43): `why`, `wait`, `pending` for a late one, whether herdr took it, and its refusal when it did not. A verifier can settle A11-245's check from the queue's `runLog` alone, after the card is dismissed. The Timeline words each event and the board's `wake` observer reads them. The prompt, the poll interval, the retry count and the stall grace are unchanged.

Acceptance:
```bash
pnpm install --frozen-lockfile && pnpm --dir ui install --frozen-lockfile
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool-wait-wake-log.test.ts src/ticket-mode/after-merge/observe.test.ts src/ticket-mode/pool-wait.test.ts
pnpm --dir ui exec rstest run --config rstest.config.ts src/run-detail/run-detail-timeline.test.tsx
```

Mutation: in `src/ticket-mode/pool-watch.ts` drop the `logEvent` call in `wakeWorker`, and every test of `pool-wait-wake-log.test.ts` fails but the prompt-text one and the Stop one, which assert that nothing changed.

Consumer-declaration: none -- no host file key or contract changes. The queue's `runLog` gains events of kind `wake`.
