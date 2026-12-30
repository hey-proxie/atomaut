Two test fixtures and one CI script over 300 lines are split by what they do, and each keeps its path. The code is moved, not rewritten, except where this list says so. `launchd-macos.yml` names the two modules the check loads, so a change to one starts it. `step-failed.ts` was missing from that list before. `project-config.e2e.test.ts` names the file that holds the mutants, where it named the cases, for the reason it gives: one mutant puts a repository's name back. No test is removed or renamed.

Acceptance:

```bash
set -euo pipefail
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/packaging/door/door-refuses-stale-head.test.ts src/packaging/launchd-macos/launchd-macos-check.test.ts src/packaging/row-file/fleet-routing.test.ts src/packaging/row-file/warnings.test.ts
```
