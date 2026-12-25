The unit tests of the repeating-lines watch and of the drained role's claim start no program. The gate as a process, the claim command and the fixture's teardown are in end-to-end files that each start at most 50 programs, and no test title is gone.

Acceptance:

```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/packaging/repeating-lines.test.ts src/packaging/repeating-lines.e2e.test.ts src/packaging/wake-drain/drain-claim.test.ts src/packaging/wake-drain/drain-claim.e2e.test.ts src/packaging/spawn-limits-ratchet.test.ts src/packaging/test-spawns-ratchet.test.ts
```
