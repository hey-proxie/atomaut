The git modules of `src/lib` are in `src/lib/git` and the ones about release and tool versions in `src/lib/versions`, each with its tests. The running tool still names its own version, and the guard that reads every module of `src/lib` reads the folders inside it too. No test title is gone.

Acceptance:
```bash
set -euo pipefail
for f in src/lib/git src/lib/versions; do [ "$(ls "$f" | grep -vc '\.types\.ts$')" -le 20 ]; done
npx tsc --noEmit -p .
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/lib/versions/tool-version-agreement-findings.test.ts src/lib/versions/tool-version-agreement-installed.test.ts src/lib/versions/tool-version-in-version-folder.test.ts src/packaging/host-project/standalone-roots.test.ts src/packaging/row-claim/row-claim-stale-rule-installed.test.ts src/packaging/ratchets/test-spawns-ratchet.test.ts
```
