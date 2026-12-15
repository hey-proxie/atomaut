HEY-110 (moved from A11-588): every shipped service's `WorkingDirectory` is the installed tool's `current` link when the machine has one (host.json's `tool` otherwise, today's bytes), the same path the launcher's `@@tool@@` names (`runningToolOf`). The work-tick unit run from `current` drops its `update-tool` step and keeps each project's `beforeTick`. A `current` unit with no `AGENT_ORG_HOST` is still a `WOULD NOT START` finding. The unattended `host:install` ends by `try-restart`ing each installed long-running service whose main process runs other code than `realpath(current)`, and says `restarted <unit>: it ran <dir>, not <target>`; it reads through a `systemctl show` seam of its own, skips a unit with no main process, and does nothing on a host with no installed tool or no `tool`.

Acceptance:
```bash
npm run typecheck
npx rstest run --config scripts/rstest/rstest.config.ts src/host-units/units-run-installed-tool.test.ts src/host-units/long-running-restart.test.ts src/host-units/host-install-unattended.test.ts src/packaging/host-tool-install.test.ts
```

Mutation: with `const tool = runningToolOf(host(), env) ?? declared;` in `shippedUnitText` (`src/host-units/shipped-unit-texts-and-declarations.ts`) changed to `const tool = declared;`, four tests fail, among them `HEY-110: a service's WorkingDirectory is the installed tool's current link`.

Consumer-declaration: none -- no host file key or contract changes; the units a host installs name `current` instead of host.json's `tool` once the update installs this release.
