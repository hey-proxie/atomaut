On a host with `/dev/shm`, the folders a run's tests make (git fixtures) are made in the run's memory folder, as its browser profiles are. Reviewers of the org's own pull requests and the liaison seat get a memory folder, and atomaut's own suite makes its run root there (HEY-487, step 3 of 3).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/memory-folder src/ticket-mode/reviewer-gate/reviewer-start-async.test.ts src/ticket-mode/reviewer-gate/claude-reviewer-shell.e2e.test.ts src/ticket-mode/liaison/seat.test.ts plugins/atomic-reviewer/port/memory-folders.test.ts src/plugins/service-manager-under-tests.test.ts src/ticket-mode/readiness/readiness.test.ts src/test-host/session-temporary.test.ts src/ticket-mode/reviewer-gate/reviewer-invocation.test.ts src/test-host/private-temporary.test.ts
```

Mutation: drop the `TEST_RUNNER_MARKS` line from `isThrownAway` in `preload.ts` and `preload.test.ts` fails; drop the `--bind` of the memory folder from `claude-reviewer-shell.sh` and `claude-reviewer-shell.e2e.test.ts` fails.

Consumer-declaration: none -- no host file key changes; an inside reviewer's and the liaison's pane gain `ATOMAUT_MEMORY_FOLDER`, `ATOMAUT_SESSION_TMPDIR` and `NODE_OPTIONS`.
