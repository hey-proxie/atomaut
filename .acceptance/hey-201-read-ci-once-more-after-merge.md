After every pull request of a finished run has merged or closed, the CI sweep reads the ticket's CI once more at once (the closing read), then only while a workflow run is not completed, for at most a day. A run still in progress at the merge, or begun in the quiet time before it, is counted. A ticket the board never counted is not read, and a merged ticket is neither warned nor held.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/ci-spend/watch-closed-read.test.ts src/ticket-mode/ci-spend/store.test.ts src/ticket-mode/ci-spend/watch.test.ts
```

Mutation: make `closing` return false and the closing-read cases in `watch-closed-read.test.ts` fail.

Consumer-declaration: none -- no host file key or contract changes.
