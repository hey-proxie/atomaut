A run is keyed `run:<role>:<repo>/<label>` by the repository the queue entry names (`plannedRepo`, `projectRepo`, `repos`, `paths`), so A11-673 on `control` is no longer asked the 20 GB that Foresay's runs peaked at under `run:worker:unknown/…`. A run's peak leaves out its heavy command's scope, which `cmd:<name>` learns, and a `run:<role>:unknown` kind is expected at the median of its newest five peaks.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/host-pressure/run-keys.test.ts src/ticket-mode/host-pressure/peaks.test.ts src/ticket-mode/host-pressure/pool-fit.test.ts src/mcp/attention/not-starting-fit-hold.test.ts src/ticket-mode/jobserver/service.test.ts
```

Mutation: make `ticketRunKeys` read only `entry.ticket` and the keys and admission cases of HEY-172 fail; make `expectedPeak` take the largest for `unknown` kinds and the median case fails.

Consumer-declaration: none -- no host file key or contract changes.
