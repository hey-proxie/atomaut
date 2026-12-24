A unit test file that is not in `spawn-limits.baseline.json` starts no program, and a `*.e2e.test.ts` that is not in it at most 50. The 716 files that started more when this came in are in that list. Each keeps the number it is listed at, plus its room, until it is made lighter: they are exempt from the zero on purpose, and the list only shrinks.

- `files` holds the files over 50, as before. `light` holds the unit test files under it, each at the larger number counted in full runs on GitHub.
- A number in `light` has 10% of room, or 2 programs where that is more.
- The lint ban on starting a program leaves `*.e2e.test.ts` out.

Acceptance:
```bash
set -euo pipefail
npx eslint src/test-host src/packaging/spawn-limits-ratchet.test.ts src/packaging/test-spawns-ratchet.test.ts eslint.config.ts
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/test-host/test-spawn-limit.test.ts src/packaging/spawn-limits-ratchet.test.ts src/packaging/test-spawns-ratchet.test.ts src/packaging/moved-entries.test.ts
```
