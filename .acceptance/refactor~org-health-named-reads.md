The org-health code never uses `null` and `undefined` for two different things, needs no lint exception for it, and reports the same as before.

Acceptance:

```bash
set -euo pipefail
if git grep -n 'ts-no-null-and-undefined' -- src/org-health.ts src/org-health.types.ts src/org-health src/work-gate/org-health src/work-gate/org-health.ts src/work-gate/org-health.types.ts; then exit 1; fi
pnpm exec eslint src/lib/unreadable.ts src/org-health src/work-gate/org-health src/org-health.ts src/org-health.types.ts
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/lib/unreadable.test.ts src/org-health.test.ts src/packaging/org-health src/packaging/outcome-clock src/packaging/tool-version/tool-version-agreement.test.ts
```
