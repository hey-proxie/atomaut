Files of `src/host-units` move into folders named for what they do. Only paths change: no line of code differs, and no re-export is left at an old path. `unit-drift/command-modules.ts` works out the root of the tool from its own address, so it goes one folder further up: `../../..`. No unit starts a file that moves. The units and settings of the two servers were searched for every old path, and none is named there. No test is removed or renamed.

Acceptance:

```bash
set -euo pipefail
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/host-units/host-check/host-check-help.test.ts src/host-units/unit-drift/command-modules.test.ts src/host-units/unit-install/long-running-restart.test.ts src/host-units/unit-install/socket-handover.test.ts src/host-units/unit-install/unit-node.test.ts src/host-units/unit-install/unit-removal.test.ts
```
