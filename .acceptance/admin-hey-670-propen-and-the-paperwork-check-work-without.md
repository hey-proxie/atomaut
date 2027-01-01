`pr:open` reads a root `package.json` that has no `scripts` (or a null one) as having none, so a `pnpm run <script>` line no longer crashes it. The paperwork check on a merged pull request was already mended; its existing test is run here.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/packaging/acceptance-commands/closure-requirements.test.ts src/ticket-mode/paperwork/read.test.ts
```
