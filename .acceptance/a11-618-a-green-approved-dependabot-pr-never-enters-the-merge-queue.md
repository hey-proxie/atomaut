The board reruns the cancelled required run that holds an approved, armed pull request no ticket holds, as it already does for a ticket's pull request (A11-618). a11ign/a11ign#5771, a Dependabot bump, sat BLOCKED at `7a671e0f` behind three cancelled `gate` runs of `ci.yml`'s meta group, and nothing reran them: `pool-watch.ts` reruns only per ticket entry. The ticketless-pulls sweep (A11-542) now reads that case with `cancelledGateRuns`, reruns the first cancelled run on a quiet head (`headIsBusy`), and keeps its tries per pull request and head in `ticketless-reruns.json`. The bound is `cancelledStep`'s: two reruns, then one stop that the board's log says and a `ticketless-pull` signal lists. No workflow file changes.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/ticketless-pulls/sweep.test.ts src/ticket-mode/ticketless-pulls/rerun-tries.test.ts src/ticket-mode/ticketless-pulls/detect.test.ts src/ticket-mode/pool-cancelled-gate.test.ts
```

Mutation: in `src/ticket-mode/ticketless-pulls/sweep.ts` skip the `answerCancelledGate` call in `readPull`, and the "#5771's shape" test fails on its first assertion (no rerun).

Consumer-declaration: none -- no host file key or contract changes. The board's state directory gains `ticketless-reruns.json`.
