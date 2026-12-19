A queued review round whose pull requests all merge or close is dropped by `settleRoundPulls`. It now logs a `round-dropped` run-log event (cause and reason copied from the `round` event that queued it, null when the log holds none) before `finished reviewed`. The run's Timeline shows it: amber "Decisions round dropped before it started: the change to the ticket's Decisions went unanswered" for cause `decisions`, grey "Queued round dropped before it started: its pull requests merged or closed" otherwise. `run-log round-dropped decisions` names it in an After-merge check (HEY-196).

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/queue/queue-round-pulls.test.ts src/ticket-mode/after-merge/observe.test.ts
pnpm ui:test
```

Mutation: delete the `logEvent(... "round-dropped" ...)` call in `drop` and the first HEY-196 test in `queue-round-pulls.test.ts` fails.

Consumer-declaration: none -- one more run-log event kind; no host file key or contract changes.
