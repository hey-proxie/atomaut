An update started from its own old-named unit renames that unit and finishes, a rename killed at any point is finished by the next update, and a folder move is whole: a link at each old path, no old path left in the host file, and the old launcher gone (HEY-280, step 1 of 2). `src/install/update-cut-short-fixture.ts` lays the host of 2026-12-19.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/install/update-from-own-unit.test.ts src/install/folder-move.test.ts src/install/host-file-paths.test.ts src/install/old-launcher.test.ts src/install/service-rename-migration.test.ts src/install/state-dir-migration.test.ts src/install/tool-home-migration.test.ts src/install/unit-home-references.test.ts src/install/tool-versions.test.ts
```

Mutation: in `src/install/service.ts`'s `stopOldUnits`, stop `old.systemd` for the auto-update too, and "HEY-280: an update that runs in agent-org-auto-update.service renames that unit and is not ended by it" fails.
