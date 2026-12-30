A run's brief tells it to call the tool through `<tool>/current`, so the command still works after the host updates itself and removes older versions, and a feedback round's brief states it again (HEY-597). Hooks stay on the version the run started on, and versions no run uses are still removed.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/run-history/run-tool-path.test.ts src/ticket-mode/run-history/run-tool-path.e2e.test.ts src/ticket-mode/run-history/run-version.test.ts src/ticket-mode/pull-opening/local-review.test.ts
```

Mutation: put `context.hook.bin` back into the brief commands in `workerRound`, and "a run is given no removable version path" fails. Drop `toolCommand` from `reviewRound`, and "a run briefed before this release" fails.
