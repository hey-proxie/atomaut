HEY-78: a herdr web ui with a prebuilt release (`.ovis/server`) and no `node_modules` or `dist` is current. `update` does not reinstall it, the terminal service runs a copy of the release under the agent-org home, and an install that did not take is not run again for the same release.

The block runs typecheck and lint, then the tests of the release, the upkeep, the terminal program, its unit, the update, doctor and `ticket:pair`. They use a temporary HOME and stand-ins for herdr, `git ls-remote` and the service manager, so nothing on the host is touched. A terminal page served by a real release is not in it: that is the ticket's After-merge check.

Acceptance:
```bash
npm run typecheck && npm run lint
npx rstest run --config scripts/rstest/rstest.config.ts src/install/terminal-release.test.ts src/install/terminal.test.ts src/install/service.test.ts src/install/update.test.ts src/install/herdr-upkeep.test.ts src/install/herdr-upkeep-release.test.ts src/install/doctor.test.ts src/ticket-mode/pair-command.test.ts
```

Mutation: with `missingPluginBuild` in `src/install/terminal-release.ts` no longer asking for a release, `two updates in a row on a machine with a current release` fails; with `installTried` in `src/install/herdr-plugin-step.ts` returning false, `an install action that fails, or leaves no release, is one failure and is not run again at that tag` fails.

Accepted departures from the plan, recorded on the ticket (https://linear.app/heyproxie/issue/HEY-78/ovis-plugin-upkeep-reinstalls-every-10-min-and-terminal-runs-unbuilt, "Decisions (Owner (Claude, delegated by the chairman), 2026-12-15)"):

1. A release counts as built with a verified `.ovis/server/releases/<v>/ovis-server` plus `dist/`, without requiring `bin/ovis-launcher`.
2. `doctor.ts` is edited so that `doctor --fix` can retry an install the loop guard holds back.
3. `docs/guide/services.md` says the terminal runs a release copy under `~/.agent-org/terminal/releases/`, not the plugin folder.

## After merge

The ticket's line: the terminal page loads with no "not built" text and `/api/health` reports `terminal_attach: true`.

Runner: agent. A verifier run, which the board starts once a release with this change is installed on the host, runs the three commands below on that host, quotes their output, and records passed or failed at `POST /api/after-merge/HEY-78/<n>`. No person runs it. 7318 is the terminal's port on `ai-server`; on another host, use the port of `tickets.terminal`.

1. `systemctl --user show agent-org-terminal.service -p ActiveState -p WorkingDirectory` prints `active`, and a folder under `~/.agent-org/terminal/releases/`. Without this, another process on the port could pass the next two.
2. `curl -sf http://127.0.0.1:7318/` exits 0 and prints a page with `<title>Ovis</title>` and no "not been built" text.
3. `curl -s http://127.0.0.1:7318/api/health` shows `"terminal_attach":true`.

On `ai-server` on 2026-12-15, before this change: the unit is active but runs from the plugin's folder (1 fails), the page already passes 2, which therefore proves nothing alone, and `terminal_attach` is `false` (3 fails).
