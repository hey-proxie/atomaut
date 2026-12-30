Files of `src/ticket-mode/reviewer-gate` move into folders named for what they do. Only paths change: no line of code differs, and no re-export is left at an old path. The hook of a reviewer's session starts `ticket:search-hook` by its command name, so a session that is running keeps working when `search-hook.ts` moves. `claude-reviewer-shell.sh` stays where it is: a Claude reviewer's session holds its full path. The recorded synchronous calls are keyed by path, so their keys are renamed. No count changes. No test is removed or renamed.

Acceptance:

```bash
set -euo pipefail
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/reviewer-gate/refused-calls/search-hook.test.ts src/ticket-mode/reviewer-gate/refused-calls/whole-check.test.ts src/ticket-mode/reviewer-gate/review-tree/own-packages.test.ts src/ticket-mode/reviewer-gate/review-tree/review-dependency-shape.test.ts src/ticket-mode/reviewer-gate/review-tree/review-head-fetch.test.ts
```
