HEY-81: a `/*` or a `//` inside a string, template or regex literal no longer blanks the code after it. The readers of the old stripper use `blankComments` (`src/lib/blank-comments.ts`), a scanner that reads those literals.

The block runs typecheck and lint, then the scanner's cases and its comparison with TypeScript's comment ranges, the tests of its readers that reach no `gh`, the toolchain-parity test (the copy is unchanged), the import graph's tests and the guards that had a stripper of their own. `src/lib/blank-comments-gh-readers.test.ts` (closure requirements, host drift, the `no-token` check) reaches the tool's `gh` readers through its imports, so this job cannot run it: CI's test job does, with the whole suite. The last command prints nothing when no switched file imports the old stripper.

Acceptance:
```bash
npm run typecheck && npm run lint
node --import ./src/test-host-setup.ts --test src/lib/blank-comments.test.ts src/lib/blank-comments-callers.test.ts src/packaging/bootstrap-copies-match-toolchain.test.ts src/packaging/check-changed-selection.test.ts
node --import ./src/test-host-setup.ts --test src/packaging/org-health.test.ts src/packaging/org-retro.test.ts src/packaging/queue-table.test.ts src/packaging/work-gate-size.test.ts src/packaging/conflict-metrics.test.ts src/packaging/board-status-health.test.ts
! grep -nE "import .*stripComments.*local-import-closure" src/lib/installed-tool-imports.ts src/lib/tree-wide-guard-org-side.ts src/acceptance-commands/command-classes-and-declarations.ts src/host-units/host-drift-findings-and-notes.ts src/remedies-say-pnpm.test.ts src/packaging/project-vocabulary.test.ts src/packaging/gh-call-inventory.test.ts src/packaging/gh-identity-declared.test.ts scripts/rstest/import-graph.ts
```
