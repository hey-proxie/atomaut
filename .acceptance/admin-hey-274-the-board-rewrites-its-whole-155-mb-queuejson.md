The board writes `queue.json` only when the queue changed (HEY-274, step 1 of 3). A change made of readings alone is joined with the next ones, at most one save every 2 seconds; any other change is on disk before `store.set` returns, and every answered write before its answer. What waits is saved as the instance exits. The file is compact JSON.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/queue-store/settle.test.ts src/ticket-mode/queue-store/store.test.ts src/ticket-mode/queue-store/crash.test.ts src/ticket-mode/queue-store/quiet-pass.test.ts
```

Mutation: make `update` in `src/ticket-mode/pool-state.ts` call `store.set(change(store.get()))` again, and `quiet-pass.test.ts` fails, printing the stack of each caller that saved nothing new.

Consumer-declaration: none -- `queue.json` keeps its path, fields and layout; only its whitespace changes.
