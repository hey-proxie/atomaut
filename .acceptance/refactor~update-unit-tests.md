The six heaviest test files of the updater start no program; before, they started about 2,390 a run. What the updater does is unchanged. Its one change is a parameter, `unpacker`, that lets a test stand in for `git archive` and `tar`; left out, they run as before.

- The six are `src/install/update.test.ts`, `src/install/update-drain.test.ts`, `src/install/update/ui-build-downloads.test.ts`, `src/install/update/after-the-move.test.ts`, `src/install/tool-copy/tool-versions.test.ts` and `src/update-tool.test.ts`. Other test files of the updater still start programs, and so do the `install.sh` tests; they are not part of this.
- One list of cases runs against real git, `tar` and `curl` and against the in-memory stand-in, so the two are held to the same answers on those cases.
- A real update, a real move to a tagged release, and a dependency install that ends well and one that fails run end to end on real git, in `*.e2e.test.ts`. The package manager is replaced in the install, because a test may not reach the registry.

Acceptance:
```bash
set -euo pipefail
npx eslint src/install src/update-tool src/update-tool.ts src/update-tool.test.ts src/update-tool.e2e.test.ts
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/install src/update-tool src/update-tool.test.ts src/update-tool.e2e.test.ts src/update-tool-listener.e2e.test.ts src/packaging/spawn-limits-ratchet.test.ts src/packaging/test-spawns-ratchet.test.ts
```
