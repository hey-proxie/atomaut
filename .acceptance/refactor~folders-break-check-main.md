Files of `src/break-check` move into folders named for what they do. Only paths change, and with them the order of import lines, which the linter sorts by path. No re-export is left at an old path. `atomaut break-check` starts from `src/commands`, which does not move. `share.ts` starts `src/bin.ts` from its own place: the path is one step longer, and names the same file. The tests that need a real host (`*.host.*`) move with their files, were type-checked here and were not run. `copies.test.ts` and `give-way.test.ts` move and are left out of the acceptance command, because one case of each fails on a Mac. The suite of this pull request's checks runs them. No test is removed or renamed.

Acceptance:

```bash
set -euo pipefail
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/break-check/copies/copy-use.test.ts src/break-check/copies/copy-watch.test.ts src/break-check/copies/more-copies.test.ts src/break-check/faults/choice.test.ts src/break-check/faults/diff.test.ts src/break-check/faults/faults.test.ts src/break-check/faults/most-faults.test.ts src/break-check/faults/own-faults.test.ts src/break-check/host-share/held-cores.test.ts src/break-check/host-share/share.test.ts src/break-check/one-run/isolation.test.ts src/break-check/one-run/limited-run.test.ts src/break-check/one-run/output-verdict.test.ts src/break-check/one-run/pause.test.ts src/break-check/one-run/run-clock.test.ts src/break-check/one-run/runner.test.ts src/break-check/one-run/scope-name.test.ts
```
