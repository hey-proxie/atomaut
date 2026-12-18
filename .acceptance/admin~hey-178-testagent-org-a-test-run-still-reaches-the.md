Every test run has a `gh` shim first on `PATH`, on every host and in CI (`src/test-run-gh.ts`, the third rstest globalSetup; `src/test-run-gh-setup.ts`, loaded by `src/test-host-setup.ts` into every worker and every `node --import ./src/test-host-setup.ts --test <file>`). The shim records each call in a ledger, passes `--version`, `version`, `help` and `extension list` to the next `gh` with an empty `GH_CONFIG_DIR`, and refuses every other call with exit 1 and one line (HEY-178). The four token variables are taken out of the run's environment. The teardown prints one line per test file that called `gh`.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/test-run-gh.test.ts src/packaging/test-run-has-gh-guard.test.ts src/packaging/check-changed-selection.test.ts src/offline-fetch.test.ts src/private-tmp.test.ts src/test-host.test.ts
```

Consumer-declaration: none -- test infrastructure: a globalSetup, a preload and their library; no module the tool runs imports them.
