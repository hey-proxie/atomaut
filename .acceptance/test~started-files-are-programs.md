A unit, workflow, launcher or package script that starts a file which does nothing is refused in CI, and `host:check` reports such a unit on a host.

Acceptance:

```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/packaging/started-files.test.ts src/packaging/started-files.e2e.test.ts src/packaging/host-units/unit-program-presence.test.ts
```
