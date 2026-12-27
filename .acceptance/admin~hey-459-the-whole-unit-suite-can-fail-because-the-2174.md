HEY-459. `ec8081520` already made the history-population scan release its caches and keep each scope text once; nothing held either part. This change moves the release into the function that scans the live tree and adds a unit test for the release and one for the shared texts. Tests and test support only.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/packaging/work-gate/host-drift-and-history-population.test.ts src/packaging/acceptance-commands/corpus-scan.test.ts
NODE_OPTIONS=--max-old-space-size=1536 pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/packaging/work-gate/host-drift-and-history-population.e2e.test.ts
```
