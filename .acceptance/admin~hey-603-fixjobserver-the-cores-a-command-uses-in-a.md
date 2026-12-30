A lease's cores are those of its own scope and of its process tree, so a command that works in a scope it made itself is not read as idle (HEY-603). CPU time that cannot be told is never 0 and takes no cores.

Acceptance:
```bash
set -euo pipefail
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/host-pressure/tree-cores.test.ts src/ticket-mode/host-pressure/lease-trees.test.ts src/ticket-mode/jobserver/idle-cores.test.ts src/ticket-mode/jobserver/lease-memory.test.ts src/ticket-mode/jobserver/lease-tree.test.ts
```
