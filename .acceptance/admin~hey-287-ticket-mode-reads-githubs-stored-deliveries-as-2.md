The source of GitHub change hints is chosen for each repository of `clones` (HEY-287, step 3 of 4): the webhook once that repository has delivered in the last 7 days, else polling, or what `tickets.eventSources` forces. `GET /api/health`, `board_status` and the Machine page of Settings say each source and why.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/change-hints/ src/ticket-mode/board-thread.test.ts src/ticket-mode/health-route.test.ts src/mcp/read-tools.test.ts src/ticket-mode/config-schema.test.ts src/ticket-mode/settings.test.ts
```

Mutation: in `webhook-source.ts`, drop the `passesOver` filter and "a repository set to poll has its deliveries passed over, and no other" in `event-source.test.ts` fails.

Consumer-declaration: none -- `tickets.eventSources` is optional, and a host file without it behaves as `auto`.
