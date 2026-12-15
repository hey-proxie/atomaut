HEY-54: `check:changed` no longer counts a test that lists a temporary or home directory as one that reads the source tree, and every run prints `tests: N of M: <rule>`.

The block runs typecheck and lint, the selection's and the benchmark's own tests, and then the benchmark over every module of the tree. It runs no other test and takes no suite slot.

The ticket's lines, and what proves each in this block:

- Why the list was so long: the pull request body's "Finding" section; the last command prints the spread it quotes.
- A one-module change selects what imports it, and shared roots still select everything and say so: `a source change does not select a test that lists a temporary directory, ...`, the two `HEY-54` tables of tree-reader cases, `a change the graph cannot follow runs the whole suite` and `the plan for a fallback says the whole suite ...` (`src/packaging/check-changed-selection.test.ts`).
- `N of M: <rule>`: `the plan for a leaf change ...`, `... for a fallback ...`, `a fallback with more than one path ...`, `the plan counts the tests the tree-reader rule added ...` and `... says 0 of the suite` (same file).
- Before and after: the pull request body's table, from `node scripts/selection-bench.ts`.

Acceptance:
```bash
npm run typecheck && npm run lint
node --import ./src/test-host-setup.ts --test src/packaging/check-changed-selection.test.ts src/packaging/selection-bench.test.ts
node scripts/selection-bench.ts
```
