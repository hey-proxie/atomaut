Retiring a reviewer reports no discarded change for the verdict files the reviewer wrote for that pull request, and still reports every other uncommitted path.

Acceptance:

```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts plugins/atomic-reviewer/port/reviewer-teardown.test.ts
```
