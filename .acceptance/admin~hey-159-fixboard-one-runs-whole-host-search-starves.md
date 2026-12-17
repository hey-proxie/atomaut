When the disk or the CPU holds starts for 5 minutes, the board names the run whose processes caused it, and at 10 minutes stops that run's one heaviest command (never its shell, its agent or the run). The runs' slice's parent weighs 25 against the board's 100 (HEY-159), `.ignore` and `.rgignore` carry the data folders, and the worker brief says to search inside the worktree. `board_status` says `Pressure cause: ...`, `needs_attention` lists the cause, and the run's timeline shows `Command stopped by the board`.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/host-pressure/watch.test.ts src/ticket-mode/host-pressure/run-processes.test.ts src/ticket-mode/host-pressure/pool-stopped.test.ts src/ticket-mode/search-ignore.test.ts src/ticket-mode/brief-common-shell.test.ts src/install/service-oom.test.ts src/mcp/read-tools.test.ts src/mcp/board-holds.test.ts src/ticket-mode/board-signals/board-signals.test.ts
```

Host check (run as `agent-org budget run --name=hey-159-host-test -- <command>` on a Linux host with a user bus; it makes scopes in a slice of its own and reads 1 GiB):
```bash
AGENT_ORG_HOST_TESTS=1 npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/host-pressure/watch.host.test.ts
```

Mutation: in `PressureWatch.#stop` (`watch.ts`), drop the `SIGTERM` call and the stop tests (`SIGTERM 13`) fail; in `causeOf` (`hold.ts`), drop the `share < CAUSE_SHARE` check and the "no run has half" test fails; in `keepRunsSlice` (`service.ts`), drop `writeRunsWeights` and the weights tests fail.

Consumer-declaration: none -- no host file key or contract changes.
