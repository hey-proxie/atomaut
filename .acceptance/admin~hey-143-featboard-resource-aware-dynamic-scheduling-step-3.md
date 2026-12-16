The fixed memory caps are gone (HEY-143, step 3 of 3). A run's scope and `agent-org-runs.slice` have no memory or swap limit, a scope or slice an earlier release capped is lifted at runtime, and every brief sizes heavy commands from `agent-org budget`. A service's page cache no longer counts as memory it holds, and occupied swap no longer makes the host busy.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/run-scope src/ticket-mode/host-pressure src/ticket-mode/brief-common-shell.test.ts src/install/service-oom.test.ts src/install/herdr-service.test.ts
```

These tests drive fake `busctl`, `systemctl`, `/proc` and cgroup files. The live check is `src/ticket-mode/host-pressure/ramp.host.test.ts`, which fills memory on a real host and so runs only with `AGENT_ORG_HOST_TESTS=1`; its output from the agents host is in the pull request.

Consumer-declaration: none -- no host file key or contract changes. An installed host's runs slice is rewritten and its running limits lifted by the update after the installing one.
