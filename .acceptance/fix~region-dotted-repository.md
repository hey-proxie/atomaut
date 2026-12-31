A Region entry is kept as `<repository>:<path>`. The patterns that read it back allowed no dot in the repository's name, so in `a11ign.github.io` no entry covered any file. They allow dots now. An entry that names another repository still covers nothing.

Acceptance:

```bash
set -euo pipefail
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/paperwork/misses.test.ts src/region-paths/quoted-paths.test.ts src/packaging/pr-open/pr-open-region.test.ts src/packaging/multi-board/multi-board-claim.test.ts
node_modules/.bin/eslint src/region-paths src/ticket-mode/paperwork/misses.test.ts src/ticket-mode/plan-claims/region-claims.ts
```
