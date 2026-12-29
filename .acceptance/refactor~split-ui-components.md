Five files of `ui/src` over 300 lines are split by what they do: the search palette, the run detail's header and timeline, the concern card and the shell's provider. Each keeps its path, and its parts are in a folder named for it. The code is moved, not rewritten. The tests of the run detail's parts moved with them, with their titles unchanged, and share two helpers in `ui/test/run-detail/run-detail-runs.ts`. A re-export of `checkRowsOf` is gone, and its importers name the module it is in. `useShell` stays in `ShellProvider.tsx`, since 44 files import it from there.

Acceptance:

```bash
set -euo pipefail
npx eslint ui
node scripts/lint-types.ts
(cd ui && pnpm exec tsc --noEmit -p tsconfig.json)
(cd ui && pnpm exec astro check)
(cd ui && pnpm exec rstest run --config rstest.config.ts src)
```
