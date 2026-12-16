The board caps each ticket run's memory (HEY-141, step 1 of 3). `startAgent` and the instance's readopt move the pane's shell, and what already runs under it, into `agent-org-run-<run>-<ms>.scope` in `agent-org-runs.slice`: 60% of RAM per run, 80% for all runs, no swap. The board's services run at `OOMScoreAdjust=100`, herdr with `OOMPolicy=continue`, and `agent-org update` writes the slice on a host installed earlier, whose units its migration rewrites. Every minute the board caps a run pane that lost its scope and raises every other pane to 500.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/run-scope src/install/service-oom.test.ts src/ticket-mode/brief-common-shell.test.ts
```

On a Linux host with a user systemd bus, `AGENT_ORG_HOST_TESTS=1 node --import ./src/test-host-setup.ts --test src/ticket-mode/run-scope/scope.host.test.ts` also kills a real allocator at a 256 MB cap and reads herdr, the instance and the ui unchanged. It skips elsewhere, so the block above proves nothing about the host.

Consumer-declaration: none -- no host file key or contract changes. A run's pane gains `AGENT_ORG_RUN_UNIT`.
