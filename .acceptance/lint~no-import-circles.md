`import-x/no-cycle` is on: files may not import each other in a circle, an `import()` inside a function and imports between `.astro` pages included. An import of a type alone does not count. `import-circles-refused.test.ts` lints real files in circles with this repository's configuration, and fails when the rule is off. It was the last rule on the list of rules to adopt, so `lint-rules-to-adopt.json` is empty. The lint package moves to its main branch at 0fbeb22, which reads an imported TypeScript file with TypeScript's parser when an `.astro` page or a `.js` file imports it. No program changes.

Acceptance:

```bash
set -euo pipefail
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/packaging/ratchets/import-circles-refused.test.ts src/packaging/ratchets/lint-rules-to-adopt.test.ts src/packaging/ratchets/comments-as-data-refused.test.ts src/packaging/check-changed/check-changed-lint-and-typecheck.test.ts src/packaging/ci-workflow/ci-lint-commands.test.ts src/packaging/whole-lint/whole-lint.test.ts
```
