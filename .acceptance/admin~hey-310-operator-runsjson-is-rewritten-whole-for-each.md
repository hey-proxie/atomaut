The operator run's records are a row each in the board's database (`board.db`, table `operator_runs`), so recording a run writes that row and no other. The runs of the old file are moved in once and the file is left as it is.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/queue-store/operator-runs.test.ts src/ticket-mode/operator/sweep.test.ts src/ticket-mode/operator/ledger.test.ts src/ticket-mode/queue-store/store.test.ts src/ticket-mode/queue-store/files.test.ts
```

Mutation: in `recordRun`, delete every row and insert them all again inside the transaction, and "recording a run writes its own row and not the other runs" fails on the size of `board.db-wal`.

Consumer-declaration: none -- no host file key or contract changes.
