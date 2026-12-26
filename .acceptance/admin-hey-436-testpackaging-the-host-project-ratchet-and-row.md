The host-project, ratchet and row-file unit tests start no program. The cases that are really about a program are in `*.e2e.test.ts` files beside them.
The row-file tests that skipped under the runner's fixture project now run: the facts they read are handed in by `declared-project.test.support.ts`.
The baselines lose 18 entries from `spawn-limits.baseline.json` and 14 from `test-spawns.baseline.json`. No product code changes.

Acceptance:
```bash
ATOMAUT_SPAWN_LIMIT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/packaging/ratchets/lint-rules-to-adopt.test.ts src/packaging/ratchets/mjs-ratchet.test.ts src/packaging/ratchets/spawn-limits-ratchet.test.ts src/packaging/ratchets/test-spawns-ratchet.test.ts src/packaging/row-file/filing.test.ts src/packaging/row-file/fleet-routing.test.ts src/packaging/row-file/warnings.test.ts src/packaging/row-file/row-file-refuses-duplicate-title.test.ts src/packaging/row-file/row-file-refuses-unreadable-wait.test.ts
```

The other test files of this change need git history or a `gh` declaration that the acceptance job cannot give; CI's `suite` runs them.

Mutation: add `"src/packaging/row-file/warnings.test.ts": 37` back to `light` in `spawn-limits.baseline.json`, and the run fails because the entry is no longer needed.

Consumer-declaration: none -- tests, their support files, comments and the two test baselines.
