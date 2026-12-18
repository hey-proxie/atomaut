On a ticket-only host (a host file with `tickets.messaging`), `messaging:check`, `messaging:pair`, `chairman:queue`, `chairman:watch` and `chairman:reply` read that key through one rule, `messagingSiteOf` in `src/messaging/config.ts`, and never the `.agent-org/project.json` of the current directory (a decoy in each test). `chairman:record` and the two daily posters refuse there by name. A project host is unchanged.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/messaging/ticket-host-commands.test.ts src/messaging/reply-cli.test.ts src/messaging/ticket-host-delivery.test.ts src/messaging/ticket-host-messaging.test.ts
```

Mutation: make `messagingSiteOf` return `resolve(cwd)` as the root for every host, and the `messaging:check` test sees the decoy's provider telegram.

Consumer-declaration: none -- no host file key or contract changes.
