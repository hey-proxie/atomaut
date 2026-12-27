The private temporary folder's age-out runs from atomaut's own `tmp-ageout.timer`, over its one rule file, and the rule leaves session folders (`run-t-*`) alone. An install enables the timer, and `host:check` reports it when it is off. The end-to-end file needs `systemd-tmpfiles` and is skipped without it.

History: full

Acceptance:

```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/host-units/temporary-ageout.test.ts src/packaging/prune-tmp/temporary-ageout.e2e.test.ts src/host-units/host-install-unattended.test.ts
```
