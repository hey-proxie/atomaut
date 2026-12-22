`needs_attention` no longer lists `not-starting` because of an old `no-start` watchdog restart: the restart counts only when it is less than `STUCK_MINUTES` (20) old, with or without a start on record (HEY-259).

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/mcp/needs-attention.test.ts src/mcp/board-holds.test.ts src/mcp/attention/not-starting-fit-hold.test.ts
```

Mutation: in `restartedForNoStartLately`, put `runs.sinceLastStartMs ?? STUCK_MINUTES * MINUTE_MS` back as the limit (passing `runs` in again), and the 9 h and 20 min restart cases fail.

Consumer-declaration: none -- no host file key or contract changes.
