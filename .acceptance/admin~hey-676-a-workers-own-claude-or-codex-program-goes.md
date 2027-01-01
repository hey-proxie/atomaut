A worker's AI program now gets a processor before tests and builds (HEY-676). Each new run that is no review's has a second scope, `<unit>-bare-<time>.scope`, at a check's CPU weight, where its Bash commands move, while the run's own scope, with the agent, has the highest weight and up to 4 cores. A reviewer's scope gets one core more. A run made by an earlier release is left as it is.

The real-host proof, `src/ticket-mode/run-scope/bare-scope.host.e2e.test.ts`, makes systemd scopes, so CI's `services` host tests run it and the block below does not: `ATOMAUT_HOST_TESTS=1 node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/run-scope/bare-scope.host.e2e.test.ts`.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/run-scope/scope.test.ts src/ticket-mode/cpu-limits/limits.test.ts src/ticket-mode/run-scope/end-left-scopes.test.ts src/ticket-mode/run-scope/end-left-processes.test.ts
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/host-pressure/resource-use/lease-trees.test.ts src/ticket-mode/worker-files/commands-group.e2e.test.ts
```
