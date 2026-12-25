`npm run check:changed` fails, naming the file and the value, when a changed file holds a private address or a named SSH key file, and does not read files the change does not touch.

Acceptance:

```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/packaging/check-changed-stages.test.ts src/packaging/check-changed-command.e2e.test.ts src/packaging/check-changed-selection.test.ts src/packaging/leak-scan-hint.test.ts
```
