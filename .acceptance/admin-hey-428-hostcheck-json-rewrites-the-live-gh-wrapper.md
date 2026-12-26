The `gh` wrapper is written only when the host file's `tool`, with links resolved, is the tool the writing process runs from (`src/host-units/wrapper-tool-rule.ts`, asked by `writeGhWrapper` and by `tool:check` while it plans). Otherwise the wrapper is not written and the refusal names the host file and both folders, so `host:check --json` given an old host file leaves the installed wrapper as it is. `host:check --help` and `host:install --help` print the usage, which says that `--json` can mend the wrapper.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/host-units/wrapper-tool-rule.test.ts src/packaging/gh-wrapper/gh-wrapper-guard.test.ts src/install/host-tool-cli.test.ts src/host-units/host-install-unattended.test.ts src/host-units/host-install-launcher.test.ts src/packaging/host-install-atomaut-launcher.test.ts src/host-units/host-check-help.test.ts src/host-units/command-modules.test.ts src/packaging/tick-survives-a-renamed-program.test.ts src/install/shell-command/shell-command.test.ts src/packaging/host-check-fix-entry.e2e.test.ts
```

History: full

Consumer-declaration: none -- no host file key changes. A host file whose `tool` is not the tool that runs a command now keeps its installed wrapper.
