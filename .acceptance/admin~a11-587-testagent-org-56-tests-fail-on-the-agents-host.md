A11-587: a test run now has the environment CI gives it. `layTestHost` makes `HOME` an empty directory of the run's own and takes a ticket run's `AGENT_ORG_TICKET` and `GH_CONFIG_DIR` out of the run's environment. `A11Y_PRIVATE_TMP_BASE`, `COREPACK_HOME` and pnpm's store and cache directories stay under the machine's home. The #3880 test in `tick-heartbeat-is-written.test.ts` puts a `gh` that refuses first on `PATH`, so it no longer writes heartbeat `1` to a real repository.

The block runs typecheck and lint, then the test files this change adds to, changes or exists to protect: the runner's own (`test-host.test.ts`), the moved Playwright path helper and the Chromium check that imports it, the #3880 heartbeat test, the launcher test (A11-587's remaining failure after HEY-96), the two files that need pnpm's caches under a swapped `HOME` (`installed-layout.test.ts`, `release-dry-run.test.ts`), and the two files that read the account's home (`opened-record.test.ts`, `reviewer-auth-detector.test.ts`).

It does NOT run the ticket's list of 17 files: that list is on the a11ign board (A11-587), which this repository cannot read, so the block cannot name them. A11-587's claim is proven by the whole suite instead: `npm run check:changed` falls back to every test file because `src/test-host.ts` is loaded into every worker. On `ai-server` it read `VERDICT pass: 21728 tests in 1537 files (349 skipped)` (the 17 files are among them). On the agents host the 17 files read 56 of 500 failing on the ticket's `main`, and 2 failing on `main` after HEY-96 (the launcher test and #3880).

HEY-111: the run also names `PLAYWRIGHT_BROWSERS_PATH` under the machine's home, so the `ui` page tests find the Chromium installed there (CI's `ui` job failed 25 page files with `Executable doesn't exist at <run home>/.cache/ms-playwright` without it).

On the base, the three new `test-host.test.ts` cases fail, and so does the HEY-111 one.

Acceptance:
```bash
npm run typecheck && npm run lint
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/test-host.test.ts src/lib/playwright-browsers-path.test.ts src/install/chromium.test.ts src/packaging/tick-heartbeat-is-written.test.ts src/packaging/host-install-agent-org-launcher.test.ts src/packaging/installed-layout.test.ts src/packaging/release-dry-run.test.ts src/ticket-mode/opened-record.test.ts src/reviewer-auth-detector.test.ts
```
