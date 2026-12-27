On a host with `/dev/shm`, a run's Playwright browser profiles are made in the run's memory folder under `/dev/shm`, not in its `TMPDIR` on the drive. The folder is bounded, is removed when the run ends, and a browser left with its profile there is still stopped (HEY-487, step 2 of 3). Test folders and reviewers are step 3.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/memory-folder src/ticket-mode/run-environment/run-environment.test.ts src/ticket-mode/run-environment/run-isolation.test.ts src/ticket-mode/run-scope/end-left-browsers.test.ts src/ticket-mode/server/forced-saves-wiring.test.ts src/test-host/session-temporary.test.ts
```

Mutation: make `movedPrefix` in `preload.cjs` answer null and `preload.test.ts` fails; drop the second base from `ownedBy` in `end-left-browsers.ts` and `end-left-browsers.test.ts` fails.

Consumer-declaration: none -- no host file key changes; a run's pane gains `ATOMAUT_MEMORY_FOLDER`, `ATOMAUT_SESSION_TMPDIR` and `NODE_OPTIONS`.
