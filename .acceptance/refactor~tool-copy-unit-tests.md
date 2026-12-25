The unit tests of the tool's copy, of `check:changed`'s stages and selection, of the board page's release asset (making it and fetching it) and of the host migration start no program. They run over stand-ins held in memory, and their real runs are in `*.e2e.test.ts` files. The product asks git what it asked before: `src/install/tool-copy/tool-copy.ts` and `scripts/ui-asset.ts` do it through a port a test can substitute, and `scripts/check-changed.ts` exports `checkChangesets`.

Acceptance:
```bash
set -euo pipefail
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/install/tool-copy src/install/update/ui-asset src/install/update/release-server-memory src/install/migration/migrate-host src/packaging/check-changed-s src/packaging/check-changed-command src/packaging/ui-asset src/packaging/spawn-limits-ratchet.test.ts src/packaging/test-spawns-ratchet.test.ts
```
