A calm host used to give a `budget run` with no `--jobs` every free core token, and a lease is a reservation, so admission then refused a 1-core review although the cores sat idle (HEY-156). Now `budgetFor` keeps a reserve (`reserveOf`: at most 2 cores and 2 GB, a quarter of the cores and a tenth of the memory on a small host) from every lease and from long starts (`admit`), and a reviewer or planning run uses the reserve and, on a calm host, borrows the cores the 1-minute load leaves idle and the memory still available. `board_status` names what holds the tokens.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/jobserver/budget.test.ts src/ticket-mode/jobserver/desk.test.ts src/ticket-mode/jobserver/budget-command.test.ts src/ticket-mode/host-pressure/admission.test.ts src/ticket-mode/host-pressure/pool-fit.test.ts src/ticket-mode/host-route.test.ts src/mcp/host-lines.test.ts
```

Mutation: make `reserveOf` return no reserve and the budget, desk and "calm host with one greedy lease" tests fail; stop `admit` borrowing (`room` always null) and the borrow and pool-fit tests fail; drop `tokens` from `pressureRead` and the host-route and host-lines tests fail.

Consumer-declaration: none -- no host file key or contract changes.
