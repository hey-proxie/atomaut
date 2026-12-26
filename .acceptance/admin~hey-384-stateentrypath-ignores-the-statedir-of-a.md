On a ticket-only or bare host that declares a `stateDir`, `stateEntryPath` and `atomaut state:path` answer under it instead of `~/.cache/atomaut` (HEY-384). A `stateDir` that is not an absolute path is refused. A host that declares none, and a host with a project, answer as before.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/host/host-config-ticket-only-state.test.ts src/ticks/state-path-command.test.ts src/ticks/state-path-command.e2e.test.ts src/packaging/source-guards/state-directory-spelled.test.ts
```

Consumer-declaration: none -- no host file key is added. A key already declared, `stateDir`, is now read on a host with no project.
