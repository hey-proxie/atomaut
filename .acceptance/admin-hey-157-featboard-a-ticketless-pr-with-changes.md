A ticketless pull request in a watched repository with changes requested at its head, or approved and conflicting, gets one ticket the board files and queues (HEY-157), instead of a `ticketless-pull` or `stalled` card. The ticket names the pull request in its title, quotes the finding, gives a 45 minute budget and carries a search line `Ticketless hand-off: <url>@<head>`, so a pull request and head never get a second ticket. The card is raised only when the board cannot file or queue the ticket, and its act says why.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/ticketless-pulls src/ticket-mode/stalls/hand-off-held.test.ts src/ticket-mode/stalls/sweep.test.ts
```

Mutation: in `handOff` (`hand-off-sweep.ts`), drop the `isHandedOff` check and the "new head while the ticket is on the queue" test fails; drop the `withKey` record before `queueIt` and the queue-refusal test files a second ticket.

Consumer-declaration: none -- no host file key or contract changes. The `tickets.filing` row's explanation gains the hand-off sentence.
