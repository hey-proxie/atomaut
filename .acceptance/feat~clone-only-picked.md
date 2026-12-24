With `tickets.cloneOrganisation` off, which is the default, the board clones no repository by itself: the only clones made are of what a person picks (onboard's ticked and profile repositories) and `doctor --fix`, or the update that runs it, of a repository the project declares. Retry on a `wrong-repo` run is not such a pick, since the worker named the repository.

Acceptance:
```bash
set -euo pipefail
npx tsc --noEmit -p .
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool-prepare/pool-org-repos.test.ts src/ticket-mode/worktree-ready/clone-organisation.test.ts src/install/onboard/clone-organisation-offer.test.ts src/install/doctor/rows/clone-rows.test.ts src/ticket-mode/settings/settings.test.ts
```
