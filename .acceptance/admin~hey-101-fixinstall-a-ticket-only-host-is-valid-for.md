A host file with a `tickets` block, no `primary` and no projects is a ticket-only host in every command (`isTicketOnlyHost`, `src/project-config.ts`), no longer only while `AGENT_ORG_TICKET` is set. `update`'s host install step (`host:install --unattended`) passes on it and installs nothing, `messaging:listen` answers OFF instead of refusing, and `start` and `status` never show the `primary` refusal. A row-mode host file that lost its `primary` (it keeps `projects`) refuses as before (HEY-101).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/install/ticket-only-host-commands.test.ts src/ticket-mode/pr-open-ticket-only-host.test.ts src/ticket-mode/serve-ticket-only-host.test.ts
```

Mutation: put the `AGENT_ORG_TICKET` gate back into `isTicketOnlyHost`, and the host install, `messaging:listen` and predicate tests of `ticket-only-host-commands.test.ts` fail.

Consumer-declaration: none -- no host file key or contract changes; a host file shaped as before now reads as ticket-only in every run.
