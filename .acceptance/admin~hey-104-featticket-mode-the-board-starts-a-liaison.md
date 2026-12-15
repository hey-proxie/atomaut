On a ticket-only host (a `tickets` block, no `primary`, no projects), step 1 of 2 of HEY-104 lets a spoken message forwarded by the listener reach the `liaison` in the host's herdr session, and lets `chairman:reply` send its answer through the provider named in `tickets.messaging`. The modules `realQueue` loads (`prompt-session.ts`, `handoff-queue.ts`, `seat-drain.ts`) no longer read the project's roster when imported; the roster path is `sessionsFile()`, which answers the roster the tool ships for a ticket-only host and the project's own file for any other. The liaison is a persistent seat there, so an order does not clear it. A project host reads what it read before.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/messaging/ticket-host-delivery.test.ts src/messaging/reply-cli.test.ts src/messaging/config.test.ts src/messaging/listen.test.ts src/prompt-session-live.test.ts src/seat-drain.test.ts
```

Mutation: put the `SESSIONS_FILE` constant back in `src/ticket-mode/seat-prompt/handoff-queue.ts`, and the import case of `ticket-host-delivery.test.ts` fails with `ProjectDeclarationRefusal`; set `"persistent": false` in `src/ticket-mode/liaison/sessions.json`, and the idle-liaison case fails with a `/clear` in the herdr calls; make `chairman:reply` read `<cwd>/.agent-org/project.json` again, and the reply cases fail with "messaging is OFF".

Consumer-declaration: none -- no host file key or contract changes; `tickets.messaging` is read where HEY-102 declared it.
