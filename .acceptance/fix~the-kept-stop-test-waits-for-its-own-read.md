The kept-page test of a ticket request's Stop leaves its first visit only once the Stop is drawn, so the request is always among what the tab kept.

Acceptance:
```bash
set -euo pipefail
pnpm --dir ui install --frozen-lockfile
cd ui
pnpm exec rstest run --config rstest.config.ts src/shell/pages-return.test.tsx
```
