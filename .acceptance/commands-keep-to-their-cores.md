A command under `atomaut budget run` and a bare command in a run are held to their share of the host by a CPU quota on their scope (HEY-477, `docs/adr/0036-a-scope-is-held-to-its-cores-by-a-quota.md`).

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/cpu-limits src/ticket-mode/jobserver/budget-command.test.ts src/ticket-mode/jobserver/budget-cpu-quota.test.ts src/ticket-mode/jobserver/service.test.ts src/ticket-mode/host-pressure/sample.test.ts
```

The 16 busy processes themselves are run on a Linux host with a user systemd bus and 8 CPUs or more: `ATOMAUT_HOST_TESTS=1 node --import ./src/test-host/test-host-setup.ts --test --test-concurrency=1 src/ticket-mode/cpu-limits/limits.host.e2e.test.ts`.

Mutation: drop the `waiting > 0 ? 0 :` in `cpuLimits`, and the test "while an ask waits for a lease nothing is free" fails.

Consumer-declaration: none -- no host file key or contract changes.
