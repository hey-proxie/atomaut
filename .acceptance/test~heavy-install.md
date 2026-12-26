The `install.sh` tests are end-to-end files, each within 50 programs: `install-sh` 45 (was 770), `install-sh-ui-build` 39 (was 496), `install-sh-command` 32 (was 141). No unit test is left among them, since every case runs the script.

- The set-up starts almost nothing: a program's path is looked up in the test's own process, and each file builds its release repository (`git init`, `git fast-import`) and its UI build once, then copies them.
- A release a case cuts later is in the repository from the start under `refs/held/`, and cutting it copies the ref into `refs/tags/`.
- No test title changed or went, and `install.sh` is unchanged. Of 31 faults planted in `install.sh`, the same 30 are caught before and after; the one that is not (the nvm branch of the Node advice) was not caught before either.

Acceptance:
```bash
set -euo pipefail
npx eslint src/install/install-sh*.ts src/install/fixtures/release-server.ts
ATOMAUT_SPAWN_LIMIT=1 A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/install/install-sh.e2e.test.ts src/install/install-sh-ui-build.e2e.test.ts src/install/install-sh-command.e2e.test.ts
```
