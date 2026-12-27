The throwaway board instance that `request-thread-load.test.ts` and the load script start now passes the start-up check of the `gh` wrapper: its host file names a primary project (a copy of the fixture project), a `home` and a `gh` block, and the wrapper the host declares is installed in its bin folder. Its clone sweep is set never to run, so a declared project cannot lead it to check out or install the checkout under test.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/loop-load/loop-load-stand-ins.test.ts src/ticket-mode/request-threads/request-thread-load.test.ts src/ticket-mode/board-server/server-host-file.e2e.test.ts src/plugins/boundary.test.ts
```

no-release: only the load script's throwaway host, its tests and a CI workflow's paths change.
