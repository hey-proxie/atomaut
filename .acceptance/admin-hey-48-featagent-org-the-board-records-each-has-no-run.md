The board records each stretch of time a ticket with no run on the board held queued runs back (the "has no run on the board" note, in all four wordings) in `<stateDir>/tickets/no-run-spans.json`, with the times the board was watching, and `agent-org doctor` decides A11-347's check from it with no board key (HEY-48). A pass prints `A11-347 check` as `pass: N spans read over 7 days; longest 22 min (...)`; a span over 30 minutes, open ones counted to now, prints `fail:` naming the ticket, the start and the length with `ok: false`. A record shorter than 7 days, or with a gap in coverage longer than 30 minutes, prints no `A11-347 check` row and an `A11-347 record` warning that says `covers 2 of 7 days` or `the board was down for 3 h`.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/span-record src/install/doctor-spans.test.ts
```

Mutation: in `verdict` (`src/ticket-mode/span-record/record.ts`) change `record.since > from ||` to `false ||`, and the 2-day record in `doctor-spans.test.ts` reads as a pass; change `longest.length > limitMs` to `>= limitMs * 2`, and the 45-minute span no longer fails.

Consumer-declaration: none -- no host file key or contract changes. One new state file, `tickets/no-run-spans.json`, beside `wait-days.json`.
