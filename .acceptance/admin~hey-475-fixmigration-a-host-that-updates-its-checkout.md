`update-tool` now runs the host file's numbered migrations (ADR 0032), as a program of the checkout it moved, after the move and before it restarts the long-running units (HEY-475).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/update-tool/host-file-migration.test.ts src/update-tool/host-file-migration.e2e.test.ts src/install/migration/migrate-host-file.test.ts src/update-tool.test.ts src/install/migration/host-format.test.ts src/install/update-units.test.ts
```

Mutation: drop the `migrateHostFileOfCheckout` call from `moveAndRestart` in `src/update-tool-program.ts`, and the e2e test fails on `formatVersion`.
