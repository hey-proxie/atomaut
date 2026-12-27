A memory cap lift or a scope stop that fails because the scope has ended is no error: nothing is logged. A call that fails on a scope the user manager still has loaded, or whose load state cannot be read, is logged as before. `liftCaps`, `stopScope` and `CpuLimits` share the rule, `isScopeGone`.

Acceptance:
```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/run-scope/scope.test.ts src/ticket-mode/run-scope/cap-pane.test.ts src/ticket-mode/run-scope/end-left-scopes.test.ts src/ticket-mode/run-scope/end-left-browsers.test.ts src/ticket-mode/cpu-limits/apply.test.ts
```
