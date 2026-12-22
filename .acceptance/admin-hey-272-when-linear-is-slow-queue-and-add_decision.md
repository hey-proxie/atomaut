Step 1 of 3 of HEY-272. A slow Linear call names the phase it waited in; every attempt logs its operation, duration, event-loop delay, sizes and limit headers, and never the key; a comment or ticket whose answer was lost is made once; a person's write goes ahead of background calls and is tried once through a breaker they opened.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/fresh-fetch.test.ts plugins/linear/linear.test.ts plugins/linear/tracker-writes.test.ts src/ticket-mode/person-writes.test.ts src/ticket-mode/person-writes-server.test.ts
```

Consumer-declaration: none -- nothing a consumer sets changes.
