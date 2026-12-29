The board registers each run that waits for fleet boxes with `fleet trial wait`, types the fleet's question into the pane of the ticket that holds an idle trial box, and says `fleet trial told` only after the pane took it (HEY-558).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/fleet-trial-waits/sync.e2e.test.ts src/ticket-mode/fleet-trial-waits/pure.test.ts src/ticket-mode/wait-on/fleet-reads.test.ts
```

Mutation: drop `memory.untold.add(ask.id)` in `fleet-trial-waits/sync.ts`, and the "told fails after a delivery" test fails.

Consumer-declaration: none -- no host file key or contract changes. The board now runs `trial` on the client `tickets.fleetCommand` already names.
