An update that moves `current` (`moveTool` answers that it moved) keeps what the new release's `host:check --json` said, after the host install, as one line in `host-check-history.jsonl` in agent-org's home (HEY-37): the time, the release before and after, and each finding's unit and problem, or that the reading failed and why. An update that moves nothing adds nothing. `agent-org doctor`'s `host-check history` row reads the last 7 days: it fails on a unit with a DIVERGED, DRIFTED or `host-install-pending` finding in two consecutive successful readings, and on a move that left no entry; with no update, or only failed readings, it prints the `update readings` warning instead, so the board's window over the row never passes on nothing.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/install/host-check-history.test.ts src/install/doctor-host-history.test.ts src/install/update.test.ts src/install/doctor.test.ts src/ticket-mode/after-merge/observe-host-history.test.ts
```

Consumer-declaration: none -- no existing host file changes meaning. The history is a new file in agent-org's home.
