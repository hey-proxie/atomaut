A reviewer is briefed with the ticket's Decisions as the tracker holds them: the run's copy moves with every read the board acts on and is read again before each brief. `add_decision` reads its write back and fails when the entry is not there. `review` with `restart: true` re-reviews a changes-requested head whose Decisions changed since its review.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/mcp/decision-then-ticket.test.ts src/ticket-mode/pool-reviewer-fresh-decisions.test.ts src/ticket-mode/decision-route.test.ts src/ticket-mode/pull-review-route.test.ts src/mcp/action-tools.test.ts plugins/atomic-reviewer/prompt.test.ts
```

Mutation: remove the `refreshTicketText` call in `briefOf` (`src/ticket-mode/pool-reviewers.ts`), and the fresh-decisions test's "a first review reads the tracker" case fails.

Consumer-declaration: none -- no host file key or contract changes.
