A load past the cores holds starts, and counts as busy, only while at least 80% of the processors are in use (`/proc/stat` over 15 s), and under that share `cpu some` is judged without the runs and services held to a share. `check_in` and `board_status` say which figure decided and name the run with the most runnable processes.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/host-pressure/confined-load.test.ts src/ticket-mode/host-pressure/processor-use.test.ts src/ticket-mode/host-pressure/runnable.test.ts src/ticket-mode/host-pressure/state.test.ts src/ticket-mode/host-pressure/watch.test.ts src/ticket-mode/host-pressure/admission.test.ts src/ticket-mode/board-routes/host-route.test.ts src/mcp/logs/host-lines.test.ts
```

On a Linux host with a user systemd bus, the 50-loop check: `ATOMAUT_HOST_TESTS=1 node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/host-pressure/confined-load.host.e2e.test.ts`.

Consumer-declaration: none -- `/api/host` only gains the optional `pressure.processors`.
