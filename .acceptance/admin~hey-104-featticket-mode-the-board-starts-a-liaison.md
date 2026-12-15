On a ticket-only host (a `tickets` block, no `primary`, no projects), HEY-104 lets a spoken message forwarded by the listener reach the `liaison` in the host's herdr session, and lets `chairman:reply` send its answer through the provider named in `tickets.messaging`. The modules `realQueue` loads (`prompt-session.ts`, `handoff-queue.ts`, `seat-drain.ts`) no longer read the project's roster when imported; the roster path is `sessionsFile()`, which answers the roster the tool ships for a ticket-only host and the project's own file for any other. The liaison is a persistent seat there, so an order does not clear it. A project host reads what it read before.

Step 2 of 2: on a ticket-only host with `tickets.messaging` on, the board keeps a `liaison` seat in `tickets.herdrSession` (`src/ticket-mode/liaison/seat.ts`, called from the pool's pass): it starts it, starts it again when it dies, closes it when messaging is off, and does nothing on a host with a project. The seat has the board's tools through `<stateDir>/liaison/mcp.json` (`agent-org mcp`), no ticket variable, and a brief that ships with the tool (`src/ticket-mode/liaison/brief.md`). `docs/guide/voice-cut-over.md` has a section for a ticket-only host.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/liaison/seat.test.ts plugins/voice/cut-over-guide.test.ts src/messaging/ticket-host-delivery.test.ts src/messaging/config.test.ts src/messaging/listen.test.ts src/prompt-session-live.test.ts src/seat-drain.test.ts
```

Mutation: put the `SESSIONS_FILE` constant back in `src/ticket-mode/seat-prompt/handoff-queue.ts`, and the import case of `ticket-host-delivery.test.ts` fails with `ProjectDeclarationRefusal`; set `"persistent": false` in `src/ticket-mode/liaison/sessions.json`, and the idle-liaison case fails with a `/clear` in the herdr calls; make `chairman:reply` read `<cwd>/.agent-org/project.json` again, and the reply cases fail with "messaging is OFF".

Mutation (step 2): make `keepLiaisonSeat` return at once, and the start cases of `seat.test.ts` fail; drop the `messaging off` close, and the close cases fail; start the seat with `AGENT_ORG_TICKET` in its pane, and the pane-environment case fails; remove the `## On a ticket-only host` section, and `cut-over-guide.test.ts` fails.

Consumer-declaration: none -- no host file key or contract changes; `tickets.messaging` is read where HEY-102 declared it.
