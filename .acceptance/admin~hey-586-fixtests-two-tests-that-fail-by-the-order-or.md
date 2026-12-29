Two tests no longer fail by the order or the speed of the runner. The pool's resume tests read each run's pane from the run, since herdr numbers panes in the order the starts reach it, and the HEY-126 test runs with either run opened first. A named-file run of `suite-admission.e2e.test.ts` that fails now prints the child's exit code, signal and stderr, and the idle and ceiling tests check that the end log names this child.

Acceptance:

```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool-resume/pool-resume.test.ts src/ticket-mode/pool-resume/pool-resume-environment.test.ts src/ticket-mode/pool-resume/pool-resume-owed.test.ts src/ticket-mode/pool-resume/restart-wake.test.ts src/ticket-mode/pool-resume/resume-menu.test.ts src/packaging/suite-slots/suite-admission.e2e.test.ts
```
