`host:install` run by a person from a copy that is not the `tool` the host file names is refused before it writes anything (HEY-480). Before, it wrote that copy's units first and was refused only at the `gh` wrapper. The refusal says nothing was installed, and names the command of the named tool and the repair of `tool`.

History: full

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/host-units/install-from-another-copy.test.ts src/host-units/wrapper-tool-rule.test.ts src/install/shell-command/shell-command.test.ts src/packaging/reviewer/reviewer-door-install.test.ts
```

Mutation: in `src/host-units/host-check-run.ts` remove the `refuseInstallFromAnotherCopy()` call in `runInstall`, and "an install from another copy is refused before it writes anything" fails.
