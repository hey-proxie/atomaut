A11-587: a test run now has the environment CI gives it. `layTestHost` makes `HOME` an empty directory of the run's own and takes a ticket run's `AGENT_ORG_TICKET` and `GH_CONFIG_DIR` out of the run's environment. `A11Y_PRIVATE_TMP_BASE`, `COREPACK_HOME` and pnpm's store and cache directories stay under the machine's home. The #3880 test in `tick-heartbeat-is-written.test.ts` puts a `gh` that refuses first on `PATH`, so it no longer writes heartbeat `1` to a real repository.

The block runs typecheck and lint, then the runner's own tests, the heartbeat file and the ticket's 17 files. On the agents host the 17 files read 56 of 500 failing on the ticket's `main`, and 2 failing on `main` after HEY-96 (the launcher test and #3880).

HEY-111: the run also names `PLAYWRIGHT_BROWSERS_PATH` under the machine's home, so the `ui` page tests find the Chromium installed there (CI's `ui` job failed 25 page files with `Executable doesn't exist at <run home>/.cache/ms-playwright` without it).

On the base, the three new `test-host.test.ts` cases fail, and so does the HEY-111 one.

Acceptance:
```bash
npm run typecheck && npm run lint
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/test-host.test.ts src/lib/playwright-browsers-path.test.ts src/install/chromium.test.ts src/packaging/tick-heartbeat-is-written.test.ts src/packaging/host-install-agent-org-launcher.test.ts
```
