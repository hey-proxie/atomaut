The board page's polling tests and the run detail's model are split into modules under 500 lines, with no change in behaviour, and the ignore list no longer holds what that cleared.

Acceptance:
```bash
set -euo pipefail
npx eslint ui
(cd ui && pnpm exec tsc --noEmit -p tsconfig.json)
(cd ui && pnpm exec rstest run --config rstest.config.ts src)
```
