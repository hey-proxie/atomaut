---
"agent-org": patch
---

The update that moves `current` rewrites the new release's units, and loads them again, in the same run (HEY-179). A unit change such as HEY-123's variable in the `instance` and `ui` plists no longer waits for the next update or for `agent-org start`: the migration runs as a program of `current`. A rewrite keeps each unit's own `PATH` and `GH_CONFIG_DIR`, so an update run from a shell with another `PATH` rewrites and restarts nothing.
