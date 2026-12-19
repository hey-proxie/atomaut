`check:changed` selects as a suite test only what the root suite's `include` runs (`src/**/*.test.ts`, `src/**/*.test.mjs`, `plugins/**/*.test.ts`). A `.test.tsx`, and a `plugins/**/*.test.mjs`, are no longer selected, since no suite runs them. `SUITE_TEST_FILES` in `scripts/rstest/select-tests.ts` is held equal to the config's `include` by a test.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/packaging/check-changed-selection.test.ts
node --input-type=module -e 'import { suiteTestFiles } from "./scripts/rstest/select-tests.ts"; const r = suiteTestFiles(["src/zz-probe.test.tsx", "plugins/x/y.test.mjs", "src/a.test.ts"]); if (JSON.stringify(r) !== JSON.stringify(["src/a.test.ts"])) { console.error(r); process.exit(1); }'
```
