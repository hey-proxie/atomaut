# Runs a restart still owes a resume survive a restart of the instance (HEY-357)

`restarts.json` now keeps the runs a boot or a herdr restart still has to resume, so a board that is replaced part-way carries on with them. After a boot, a wait on the run's own background work no longer keeps it waiting; a declared wait on something outside the host does.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool-resume-owed.test.ts src/ticket-mode/pool-resume.test.ts src/ticket-mode/pool-resume-environment.test.ts src/ticket-mode/pool-resume-reseat.test.ts src/ticket-mode/pool-idle-transcript.test.ts src/ticket-mode/allowance-reset.test.ts src/install/herdr-restart-check.test.ts
```

Mutation: in `restart-reading.ts`, make `recordRestart` write no `owed` and the four-run case with a background wait fails, with only two runs started again.

Consumer-declaration: none -- no host file key or contract changes; an older release ignores the new `owed` field of `restarts.json`.
