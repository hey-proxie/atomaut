The board, DORA, readings and trace code hold no `any`. A list that feeds a figure goes through `everyItemShaped`, which refuses an item that is no object and names the list and the position, so a figure is never quietly too low; the one exception to the naming is a `null` pull request read through the GitHub plugin, which fails inside the plugin's `asListJson` with a plain `TypeError`, as it does today, before the named refusal is reached; the five places that already passed over such an item still do, through `onlyShapedItems`. A line of a session file has one type, `TranscriptRecord`, shared with ticket mode. What differs is on input that failed or was no object before: those refusals have names, a host declaration or a registry document that is no object is reported as unreadable, and an arm's reading that is no object counts as none. No test is removed or renamed.

Acceptance:

```bash
set -euo pipefail
node scripts/lint.ts
node scripts/lint-types.ts
node_modules/.bin/tsc --noEmit -p tsconfig.json
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/readings/dora-budget-spent-is-not-a-timeout.test.ts src/trace/github-reads/trace-github-budget.test.ts src/lib/shaped.test.ts
```
