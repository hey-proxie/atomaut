Step 2 of 2 of HEY-104: on a ticket-only host (a `tickets` block, no `primary`, no projects) with `tickets.messaging` on, the board keeps a `liaison` seat in `tickets.herdrSession` (`src/ticket-mode/liaison/seat.ts`, called from the pool's pass once a minute). It starts the seat, starts it again when it dies, closes it when messaging is off, and makes no herdr call on a host with a project. The seat has the board's tools through `<stateDir>/liaison/mcp.json`, no ticket variable, and a brief that ships with the tool (`src/ticket-mode/liaison/brief.md`). `docs/guide/voice-cut-over.md` has a section for a ticket-only host.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/liaison/seat.test.ts plugins/voice/cut-over-guide.test.ts src/messaging/ticket-host-delivery.test.ts src/ticket-mode/serve-ticket-only-host.test.ts src/packaging/row-mode-cycle.test.ts src/wake-seat-start.test.ts
```

Mutation: make `keepLiaisonSeat` return at once, and the start cases of `seat.test.ts` fail; drop the close when messaging is off, and the "switched off" case fails; put `AGENT_ORG_TICKET` in the seat's pane environment, and the pane-environment case fails; ignore a refused close of a dead seat's workspace, and the "will not close" case fails; remove the `## On a ticket-only host` section of the guide, and `cut-over-guide.test.ts` fails.

Consumer-declaration: none -- no host file key or contract changes; `tickets.messaging` is read where HEY-102 declared it.
