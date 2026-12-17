On a ticket-only host, `host:check` in every mode (plain, `--fix`, `--fix --dry-run`, `--install`, `--json`) says `this is a ticket-only host` and writes nothing, and `pr:open` outside a ticket run refuses by name with exit 2; a row-mode host with no `primary` still refuses for the `primary`.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/install/ticket-only-host-host-check.test.ts src/install/host-check-history.test.ts src/ticket-mode/pr-open-ticket-only-host.test.ts src/install/ticket-only-host-commands.test.ts
```

Mutation: make `ticketOnlyHostWhy` return null and the ticket-only cases in `ticket-only-host-host-check.test.ts` fail.

Consumer-declaration: none -- no host file key or contract changes. A host with a `primary`, or a ticket run, takes the path it took before.
