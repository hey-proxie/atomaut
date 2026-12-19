The board's `fleet-boxes` signal source reads the control plane's box record (`fleet status --json`, `boxAlerts`) once an hour and lists one `needs-you` item for each box that is off the network or off the build, closing it when the box leaves the record (HEY-209).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/fleet-boxes/sweep.test.ts src/ticket-mode/fleet-boxes/read.test.ts src/ticket-mode/board-signals/board-signals.test.ts
```

Mutation: in `signalsOf` (`src/ticket-mode/fleet-boxes/sweep.ts`) make `outranks` always return false for the network condition, and the "both unreachable and off-build" test fails.

Consumer-declaration: none -- no host file key or contract changes. `tickets.fleetCommand` is read as before.
