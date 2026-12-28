Thirteen rules leave `lint-rules-to-adopt.json`, and the tree has no report of them and no comment that turns one off. An error that is thrown again carries the one that caused it. A re-plan that fails because the network did is given the transient retry, and one the tracker refused is given its one retry. Every reader of terminal text strips escapes with one `stripAnsi`, and the checks that refused an ASCII control character now refuse U+0080 to U+009F as well.

Acceptance:

```bash
set -euo pipefail
node scripts/lint.ts
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/packaging/ratchets/lint-rules-to-adopt.test.ts src/lib/text/strip-ansi.test.ts src/ticket-mode/pane-screen/pane-redact.test.ts src/ticket-mode/pool/blockers/blocker-findings-in-plans.test.ts
```
