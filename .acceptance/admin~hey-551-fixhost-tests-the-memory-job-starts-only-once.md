The runner's wait for a quiet disk takes as many quiet looks in a row as the pressure state does, and the ramp host test waits too. The workflow `memory-host-tests-repeat` runs the memory host tests on ten runners.

Acceptance:

```bash
set -euo pipefail
npx rstest run --config scripts/rstest/rstest.config.ts src/packaging/host-tests/wait-for-quiet.e2e.test.ts
test "$(grep -c 'await waitForQuiet(' src/ticket-mode/host-pressure/ramp.host.test.ts)" = 1
test "$(grep -rl 'QUIET_SAMPLES = ' src scripts)" = src/ticket-mode/host-pressure/quiet-samples.ts
```
