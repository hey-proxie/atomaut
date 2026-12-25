# HEY-400: doctor says when host.json's `tool` is not the installed version

`doctor` has a `host file tool` row that fails while `tool` is not the installed version's link, naming both versions and `atomaut tool:check --fix`. That command changes `tool` and the `gh` wrapper only. An update moves `tool` to the link as the host file's migration 3.

`host-tool-cli.test.ts` imports the wrapper writer, whose import closure reads git history.

History: full

Acceptance:

```bash
node --import ./src/test-host/test-host-setup.ts --test src/install/doctor/rows/host-tool-row.test.ts src/install/doctor/diagnose.test.ts src/install/host-tool-cli.test.ts src/install/migration/host-tool-migration.test.ts src/install/migration/host-format.test.ts src/install/update-units.test.ts src/ticket-mode/hook/host-tool-refusal.test.ts
node --import ./src/test-host/test-host-setup.ts --test src/lib/tool-version-mirror.e2e.test.ts
```
