With no `ATOMAUT_HOST`, on a host set up with `host:install` only, `state:path` and the `ticket:*` commands now read the host file the installed services name, through `bin.ts` and through the `atomaut` command, with or without a leftover `~/.atomaut/host.json` (HEY-383).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/install/host-file/host-install-units.test.ts src/install/host-file/host-file.e2e.test.ts src/plugins/host-exposure.test.ts src/test-host/test-host.test.ts src/install/shell-command/launcher.test.ts src/host-units/launcher-render.test.ts src/install/paths.test.ts src/ticks/state-path-command.test.ts src/host-units/unit-asks.test.ts src/packaging/home-checkout-refusal.test.ts
```

Mutation: remove `?? hostInstallHostFile(home, read)` from `hostFilePath` and the unit-only cases of `host-install-units.test.ts` fail; give the launcher its old unconditional export and the leftover case through the launcher in `host-file.e2e.test.ts` fails.
