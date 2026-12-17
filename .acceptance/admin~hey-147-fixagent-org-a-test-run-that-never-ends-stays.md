A test run that never ends no longer holds a suite slot for good (HEY-147).

- `src/ticket-mode/pull-review-route.test.ts` seeds its pull request in the repository the sweep reviews for the clone `nbl-ui-netbox`, whatever owner the declared project has, and its waiting test fails at once, naming the repositories the sweep listed, when the sweep ends without reading the pull request. `src/ticket-mode/pull-review-route-owner.test.ts` runs the file under another owner.
- `scripts/rstest/rstest.config.ts` gives every test and hook 5 minutes (`src/packaging/rstest-timeouts.test.ts`).
- A run that holds a slot for 60 minutes (`MAX_HOLD_MS`) is sent `SIGTERM`, then `SIGKILL` after 30 s, with everything it started. `holdSuiteSlot`'s shell holder and `runUnderSlot`'s timer, with the watcher behind it, write one line to `overruns.log` and say why on stderr. `node src/suite-slot-hold.ts report` lists the runs ended (`src/packaging/suite-slot-ceiling.test.ts`).

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pull-review-route.test.ts src/ticket-mode/pull-review-route-owner.test.ts src/packaging/rstest-timeouts.test.ts src/packaging/suite-slot-ceiling.test.ts src/packaging/suite-slot-hold.test.ts src/packaging/suite-slots.test.ts
```

Mutation: in `WATCH_SCRIPT`, run `end_caller` without `& wait $!`, and the case where the run exits from its own `SIGTERM` handler fails. Seed the pull request in a hardcoded `other/nbl-ui-netbox`, and four cases of `pull-review-route.test.ts` fail in 2 s with "the sweep ended without reading". On the base, `pull-review-route-owner.test.ts` ends red after 240 s instead of passing.

Consumer-declaration: none -- no host file key or contract changes.
