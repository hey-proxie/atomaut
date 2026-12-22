Step 2 of HEY-289: four alert rules in the monitoring store's Grafana, proven by a replay of the ticket's 24 hours; a "failing now" view; lines that are no failure left out of errors; and a stopped instance or ui no longer counted by systemd as a failed unit. The rules are read in Grafana until step 3.

`install.test.ts` holds the rule files: the fourth is written from `should-have-run.yaml`, none fires for want of data, an install puts both files where Grafana reads them, and a unit taken off the list has its rule deleted. `service.test.ts` holds the exit status of the instance's and the ui's units.

Two tests need a tool that CI does not have, so they are skipped here and were run for the pull request: `replay.host.test.ts` (Docker) loads the made-up 24 hours into a throwaway store and reads the firing alerts, and `vector.host.test.ts` (a Vector 0.64.0 binary) runs `vector test` over each line that is and is not an error.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/monitoring/install.test.ts src/install/service.test.ts src/packaging/project-vocabulary.test.ts
```

Consumer-declaration: none -- no host file key or contract changes.
