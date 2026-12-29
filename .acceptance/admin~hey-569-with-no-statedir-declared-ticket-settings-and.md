A host that declares no `stateDir` keeps all its state in `~/.local/state/atomaut`: ticket settings, `stateEntryPath` and `atomaut state:path` give the same directory (HEY-569). `atomaut update` moves each entry of `~/.cache/atomaut` there, except `tmp`, and leaves a link at each old path. A host that declares a `stateDir` answers as before, and nothing of it moves.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/packaging/host-state-directory/host-state-directory-wiring.test.ts src/ticks/state-path-command.e2e.test.ts src/packaging/source-guards/state-directory-spelled.test.ts src/install/migration/state-entry-migration.test.ts src/install/migration/state-directory-migration.test.ts src/install/migration/folder-move.test.ts src/install/migration/folder-move.e2e.test.ts
```

Consumer-declaration: none -- no host file key is added. The default of `stateDir` is now one directory for every reader.
