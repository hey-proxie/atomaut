Finding a review's file no longer opens every file of the reviewer's checkout on the board's thread (HEY-535). The search opens only verdict-named files made since the checkout was made ready, one at a time and asynchronously, and remembers what each said until its size or time changes. `verdictFileOf` answers a promise or a value (reviewer contract 2.8).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts plugins/atomic-reviewer/port/verdict-search.test.ts plugins/atomic-reviewer/port/verdict-reader.test.ts src/ticket-mode/pool-reviewers/pool-interleaved.test.ts src/ticket-mode/pool/decisions/pool-flag-again.test.ts src/packaging/blocking-calls/blocking-calls-ratchet.e2e.test.ts src/ticket-mode/request-threads/board-thread-sync-guard.test.ts
```
