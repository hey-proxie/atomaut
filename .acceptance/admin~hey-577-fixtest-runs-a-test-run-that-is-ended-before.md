HEY-577, step 2 of 2: atomaut's readers take a test run with a file that has no result as red. `check:changed` fails a run that exits 0 with no report or without a file it asked for, a run the suite slot ends idle names the unfinished files (under `check:changed` too), and the reviewer's rule says a run with no `VERDICT pass` line did not pass. Moves to `@hey-proxie/toolchain` 0.21.0.

The block runs the test stage over a stand-in rstest, the stage runner's ending, a real idle end of three test files (one hanging), `budget run` around an ended command, the tree-wide guard's reading, the reviewer's rule and a two-project `ui` run. On the base, the stage, ending, `check:changed` idle and rule cases fail.

Acceptance:
```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/packaging/check-changed/check-changed-unfinished.test.ts src/packaging/check-changed/check-changed-stages.test.ts src/packaging/suite-slots/suite-slot-idle-verdict.e2e.test.ts
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/jobserver/budget-command-ended.e2e.test.ts src/lib/tree-wide-guard.test.ts plugins/atomic-reviewer/whole-check-rule.test.ts
pnpm --dir ui exec rstest run --config rstest.config.ts test/unfinished-files
```
