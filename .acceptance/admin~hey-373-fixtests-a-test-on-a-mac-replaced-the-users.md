The last two runners that change a service now ask the refusal of step 1: the monitoring install's, and the one an update refreshes the collector's rules with.

- `runShown` (`src/monitoring/install.ts`) and `runQuietly` (`src/monitoring/refresh.ts`) refuse, in a test run, a call on a real service before anything is started.
- The source test lists both as routed, so either losing its check turns it red.

Acceptance:
```bash
npx eslint src/monitoring src/packaging/service-manager-callers.test.ts
npx rstest run --config scripts/rstest/rstest.config.ts src/packaging/service-manager-callers.test.ts src/monitoring/install.test.ts src/monitoring/refresh.test.ts
```
