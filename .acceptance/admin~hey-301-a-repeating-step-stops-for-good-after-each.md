A pass of a repeating step that crashed and is retried, by a person or by the board, is still that pass: the retried run keeps its `continues`, and a retried run for what remains of a partial one is still dropped for a Canceled ticket (HEY-301, step 2 of 2).

`queue-next-pass.test.ts` retries for each reason the board has and checks the limit after one. `pool-next-pass.test.ts` retries through the pool and reads the worker's brief.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/queue/queue-next-pass.test.ts src/ticket-mode/pool-next-pass.test.ts
```

Consumer-declaration: none -- no host file or queue field changes meaning.
