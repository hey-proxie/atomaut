What GitHub and the other code hosts answer says "nothing" in one way: a field that has no value is left out, or carries a word where that means something else. No type of these reads allows both `null` and a missing field. An older plugin that still answers `null` is read as before.

Acceptance:

```bash
set -euo pipefail
if grep -rnE 'eslint-disable.*ts-no-null-and-undefined' plugins/github src/plugins/fakes src/ci src/holds src/org-watch.types.ts src/review src/specs src/pulls src/plugins/contracts/code-host*; then exit 1; fi
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/plugins src/ci src/holds src/lib/received.test.ts plugins/github/present-fields.test.ts src/ready-label-audit src/ticket-mode/body-checks src/ticket-mode/pr-state-machine src/ticket-mode/pool-settle plugins/github/pulls plugins/github/rows plugins/github/stack plugins/github/workflow-runs
```
