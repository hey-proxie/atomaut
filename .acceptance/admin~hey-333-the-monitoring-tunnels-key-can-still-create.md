The shipper install now prints, after the store's command, a `sudo` command that stops the monitoring tunnel's key (and every other SSH login of that user) from creating Unix sockets on the shipper, and the command that reads the setting back. The installer runs neither.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/monitoring/install.test.ts
grep -c '60-atomaut-monitoring.conf' docs/guide/monitoring.md
```

Consumer-declaration: none -- nothing a consumer sets changes.
