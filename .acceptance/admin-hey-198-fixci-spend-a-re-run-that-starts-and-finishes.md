A completed workflow run that the board holds as settled is read again, on the sweep that first lists it, when the code host lists a newer attempt of it (HEY-198). The card counts the re-run's jobs and the CI-spend hold sees their minutes. Code host contract 4.13.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/ci-spend/watch.test.ts src/ticket-mode/ci-spend/store.test.ts plugins/github/ci-spend.test.ts src/plugins/fakes/code-host.test.ts plugins/github/conformance.test.ts
```

Mutation: make `addRunWithJobs` skip a settled run whatever its attempt and the two HEY-198 cases in `plugins/github/ci-spend.test.ts`, the two in `watch.test.ts` and the conformance check "readBranchCi reads again a run whose listed attempt is newer than the one the caller holds" fail.

Consumer-declaration: none -- no host file key changes; the code host contract goes from 4.12 to 4.13 (a minor: `attempt` is optional, and a plugin of 4.12 that calls `settled.has` works on the map).
