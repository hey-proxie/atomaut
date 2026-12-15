HEY-108: a pull request a person opens with a `Closes`/`Refs` line naming a ticket whose run ended `needs-human` with no pull request is adopted by the tracker refresh (once in ten minutes for each key), with its state read from the code host, so a merged one completes the ticket and an open one is held by the run instead of being listed as a ticketless pull request. A `merged` or `closed` state a run recorded for a pull request it holds survives a tracker read that leaves it out. `openPullUrlsOf` returns each pull request's own GitHub address, pull request addresses are compared in one canonical form (`canonicalPull`/`samePull`), and the ticketless sweep also treats a pull request as held when a run recorded it under the repository's configured name.

Acceptance:
```bash
npm run typecheck && npm run lint
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool-naming-adoption.test.ts src/ticket-mode/pool-blocker-cleared.test.ts src/ticket-mode/board-view/pull-url.test.ts src/ticket-mode/ticketless-pulls/sweep.test.ts plugins/github/code-host.test.ts
```

Mutation: stop `refreshTracker` calling `adoptNamingPulls`, and the adoption, completion and throttle cases fail; make `openPullUrlsOf` rebuild the address from `repo`, and the code host case fails; drop the configured-name check in the sweep's `readPull`, and the old-name case fails; drop `endedAndUnread` from `recordPullStates`, and the kept-state case fails.

Consumer-declaration: none -- ticket mode's own tracker refresh, board view and sweep, and the GitHub code host plugin; `ticket:serve` and the board are the only consumers, and all change in this pull request.
