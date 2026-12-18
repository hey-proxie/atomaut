Near the tracker's active-ticket limit (more than 85%), the board archives canceled tickets after 1 day and done ones after 2, under the same conditions as before (no open pull, sub-issue, unsettled run or open After-merge check), and logs each pass's count. Below the threshold the wait stays 7 days.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/tracker-upkeep plugins/linear/archive.test.ts src/plugins/fakes/tracker.test.ts
```

Mutation: make `archiveWaits` ignore `pressed` (always 7 days), and the "at 226 of 250" test fails.

Consumer-declaration: none -- no host file key changes; `ClosedTicket.canceled` is an optional field of contract 1.11's `closedTickets`.
