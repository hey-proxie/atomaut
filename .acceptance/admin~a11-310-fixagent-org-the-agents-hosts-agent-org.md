`agent-org update` on an org host says `pointed <binDir>/agent-org at <agent-org home>/tool/current` when it replaces a launcher that ran another copy of the tool, and a host file with no `tool` has such a launcher brought onto `current` too (A11-310).

History: full

The launcher test reaches the host-drift notes, which read `git log`, so this run needs the full history.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/host-units/host-install-launcher.test.ts src/host-units/launcher-render.test.ts
```

Mutation: delete the `out(`${moved}\n`)` line in `src/host-units/gh-wrapper-and-notes.ts`, and the launcher test's "pointed" assertions fail.

Consumer-declaration: none -- no host file key or contract changes.
