CI refuses a shipped unit, workflow, launcher or package script that starts a file of ours with node when that file does nothing. On a host, `host:check` reports an installed unit that starts a command's module in place of its script, also inside a `sh -c '...'` line, and names the script to start.

Acceptance:

```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/packaging/started-files.test.ts src/packaging/started-files.e2e.test.ts src/packaging/programs-start.e2e.test.ts src/packaging/host-units/unit-program-presence.test.ts
```
