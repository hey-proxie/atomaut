Step 1 of 3 of HEY-278. Every job of every workflow has `timeout-minutes` (`dependabot-auto.yml`, which toolchain generates, and the two jobs that call a toolchain workflow get theirs from toolchain, step 3). On CI, `ui:test` ends itself after 10 minutes, red, and prints what was still running and the failures grouped by message. A page wait ends after 20 seconds, before its test does, and the wait for `astro preview` ends at its own deadline.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ci-job-limits.test.ts
pnpm --dir ui exec rstest run --config rstest.config.ts test/run-limit
```

The second command needs `pnpm --dir ui install` and Chromium.

Mutation: remove `timeout-minutes` from the `ui` job of `.github/workflows/ci.yml`, and "every job of every workflow has a time limit" fails, naming `ci.yml: ui`. Remove the `signal` from the `fetch` in `ui/test/site.ts`, and "ends at its deadline, quoting the server's stderr, …" fails.

Consumer-declaration: none -- no host file key or contract changes; workflows and test tooling only.
