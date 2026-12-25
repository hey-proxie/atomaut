A test's throwaway repository starts no background upkeep, and the acceptance runner's end-to-end test makes the repository it copies that way.

Acceptance:

```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/acceptance-runs-in-worktree.e2e.test.ts
```
