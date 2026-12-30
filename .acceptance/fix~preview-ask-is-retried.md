The page tests' wait for `astro preview` gives one ask at most 5 seconds and then asks again. Before, the first ask was given all of the 30 seconds, so a server that took one connection and never answered it failed the file. The whole wait still ends at 30 seconds. A test with a server that never answers its first connection fails without the change. That a hung ask is what failed the one run seen is likely and not proven. Only tests change.

Acceptance:

```bash
set -euo pipefail
npx eslint ui/test
(cd ui && pnpm exec tsc --noEmit -p tsconfig.json)
(cd ui && pnpm exec rstest run --config rstest.config.ts test/run-limit/run-limit.test.ts)
```
