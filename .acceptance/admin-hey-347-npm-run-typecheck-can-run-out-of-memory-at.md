The root `typecheck` script states a 4 GB heap (HEY-347). Node cuts its default heap under a memory cap, and a cold typecheck then ran out of memory with no type error. A caller's own `--max-old-space-size` in `NODE_OPTIONS` comes after the script's, and wins.

Acceptance:
```bash
npm run typecheck
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/packaging/check-changed-lint-and-typecheck.test.ts src/packaging/suite-slot-hold.test.ts
```
