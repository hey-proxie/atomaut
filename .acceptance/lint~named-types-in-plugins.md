No `any` is written in the plugins or their contracts. A field that an answer may not have is left out and never `null`: the GitHub plugin drops the `null`s where it parses, and core drops them from the answers of an older plugin. Five fields of a pull request keep `null`, because there it says something: no review required, never edited, not armed, not queued, no checks. The reviewer's order texts take a pull request whose number is known. What differs is that review and row answers held in memory no longer have keys such as `"closedAt": null`. No test is removed or renamed.

Acceptance:

```bash
set -euo pipefail
node scripts/lint.ts
node scripts/lint-types.ts
node_modules/.bin/tsc --noEmit -p tsconfig.json
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/plugins/code-host-answers.test.ts src/packaging/pr-state/red-pr-one-decider.test.ts src/packaging/project-vocabulary.test.ts src/packaging/row-state/row-mode-cycle.test.ts
```
