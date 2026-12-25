A finding routed to the board that owns a moved repository (HEY-138) is searched for on that board's own tracker before it is filed. The sweep's send carries `unlessCovered: true`; the owning board's filing route runs `coveredBy` and, when an open ticket (or one closed in the last 7 days) names the title, files nothing and answers `{ key, covered: true }`. The sending board records that key in its ledger with `counted: false`, so it is never sent again. A person's `file_ticket` does not set the flag and is filed as asked.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/board-filing/moved-repository.test.ts src/ticket-mode/tracker-write-route.test.ts src/ticket-mode/repo-holds/owning-board.test.ts
```

Mutation: make `fileTicket` ignore `unlessCovered` and the HEY-218 cases in `tracker-write-route.test.ts` and `moved-repository.test.ts` fail.

Consumer-declaration: none -- no host file key or contract changes.
