A ticket-only host (a `tickets` block, no `primary`, no projects) names its messaging in `tickets.messaging` of its host file, read by the same parser as a project's `messaging` key (`parseMessagingConfig`), so the keys and the refusals are the same and a refusal names the host file and `tickets.messaging.<field>`. `messaging:listen` reads it and, with none, refuses by name saying where messaging is set; `agent-org plugin install voice` writes it (leaving `host.json.bak`); doctor's voice rows run there and fail by name as on a project host, with fix lines that name `agent-org plugin config voice ...`. A host with a project reads `project.json` exactly as before and refuses a `tickets.messaging` of its host file (HEY-102).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/messaging/ticket-host-messaging.test.ts src/messaging/config.test.ts src/install/ticket-only-host-commands.test.ts src/plugins/messaging-state.test.ts src/plugins/cli.test.ts src/ticket-mode/config-schema.test.ts
```

Mutation: make `listenWhenConfigured` read `readMessagingConfig(root)` for the blank checkout again (or make `parseMessagingConfig` ignore its `key`), and the acceptance 1 to 3 tests of `ticket-host-messaging.test.ts` fail; make `messagingChecksOfFile` return `[]` when `projectPathOf` is null, and acceptance 4 fails.

Consumer-declaration: host file key `tickets.messaging`, new: read only on a ticket-only host and refused by name on a host that declares a project; a ticket-only host that sets none now refuses in `messaging:listen` where it answered OFF.
