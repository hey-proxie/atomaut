HEY-78: a herdr web ui with a prebuilt release (`.ovis/server`) and no `node_modules` or `dist` is current. `update` does not reinstall it, the terminal service runs a copy of the release under the agent-org home, and an install that did not take is not run again for the same release.

The block runs typecheck and lint, then the tests of the release, the upkeep, the terminal program, its unit, the update, doctor and `ticket:pair`. They use a temporary HOME and stand-ins for herdr, `git ls-remote` and the service manager, so nothing on the host is touched. A terminal page served by a real release is not in it: that is the ticket's After-merge check.

Acceptance:
```bash
npm run typecheck && npm run lint
npx rstest run --config scripts/rstest/rstest.config.ts src/install/terminal-release.test.ts src/install/terminal.test.ts src/install/service.test.ts src/install/update.test.ts src/install/herdr-upkeep.test.ts src/install/herdr-upkeep-release.test.ts src/install/doctor.test.ts src/ticket-mode/pair-command.test.ts
```

Mutation: with `missingPluginBuild` in `src/install/terminal-release.ts` no longer asking for a release, `two updates in a row on a machine with a current release` fails; with `installTried` in `src/install/herdr-plugin-step.ts` returning false, `an install action that fails, or leaves no release, is one failure and is not run again at that tag` fails.
