With no publisher installed, the Plugins page's Publisher card shows slack's install command and no `Install slack` button, which was always refused. The rule reads a setting's `placeholder` from the manifest. A host that still names slack by the old `tickets.publish` key keeps the sentence that says to run `atomaut doctor --fix`, with no button.

Acceptance:
```bash
node --import ./src/test-host-setup.ts --test src/plugins/health.test.ts
pnpm --dir ui exec rstest run --config rstest.config.ts src/plugins/plugins-states
```

Consumer-declaration: none -- no host file key is added or changes what a value means.
