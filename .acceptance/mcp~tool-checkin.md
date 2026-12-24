# `check_in`: a whole check-in in one read

`atomaut mcp` has a read-only `check_in { since?, detail? }`. It answers, in order: the lanes' counts and each item that needs a person in full; what changed since `since` (20 minutes by default); the runs under way; the queued runs that cannot start; the host; the errors that repeat. The sources are read at once, each given 8 s, and one that fails or hangs costs only its own part. The board serves the run changes at `GET /api/run-changes`, which a run may not call.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/mcp/check-in/check-in-tool.test.ts src/ticket-mode/run-changes-route.test.ts src/ticket-mode/hook-board-log-routes.test.ts
```

Mutation: in `checkInText`, drop `changesPart(said)` and the order and change-line tests fail. In `check-in-reads.ts`, make `part` answer `{ value: await read, failure: null }` and the failing-source cases fail.

Consumer-declaration: none -- no host file key or contract changes.
