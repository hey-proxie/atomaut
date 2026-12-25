`atomaut doctor`'s GitHub rows read with a token, and never ask GitHub anonymously. A rate-limit refusal is a `WARN` saying `could not check: rate limited, retry after <time>`, not a failure of the thing checked. With a scheduler App declared, the board row asks as the App first, and the `organisation clones` row lists as the workers' account where the shell names none.

The tests use stand-ins for `gh` and the minter: nothing reaches GitHub.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts plugins/github/checks/doctor-gh.test.ts plugins/github/checks/preflight-checks.test.ts plugins/github/app-token.test.ts plugins/github/repository/repositories.test.ts plugins/github/merge-flow/merge-flow-checks.test.ts plugins/github/index.test.ts src/install/doctor/code-host-section.test.ts src/install/doctor/rows/clone-rows.test.ts src/ticket-mode/worktree-ready/org-repos.test.ts plugins/github/repository/repository-name.test.ts src/install/doctor/rows/origin-rows.test.ts src/install/doctor/repairs.test.ts
```
