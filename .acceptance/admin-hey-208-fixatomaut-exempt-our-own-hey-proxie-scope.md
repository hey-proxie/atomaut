HEY-208: our own `@hey-proxie/*` scope is exempt from the release-age window. `pnpm-workspace.yaml` (and `ui/pnpm-workspace.yaml`) carry `minimumReleaseAgeExclude: ['@hey-proxie/*']`, which pnpm 12 reads, and CI's `release-age` hold and the clone-install sweep read the same list (from the base revision, and from origin's tree). A fresh third-party entry is still held.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/release-age/release-age.test.ts src/release-age/release-age-exclude.test.ts src/ticket-mode/clone-install/refresh.test.ts src/ci-ui-job.test.ts src/layout-check.test.ts
node src/layout-check.ts
grep -q "trusted publishing" SECURITY.md && grep -q "hey-proxie/\*" SECURITY.md
pnpm install --frozen-lockfile --ignore-scripts --config.minimumReleaseAge=0 && pnpm --dir ui install --frozen-lockfile --ignore-scripts --config.minimumReleaseAge=0
```

Mutation: empty `excludedOf`'s result in `release-age.ts`, and the "fresh own entry is not asked about" test fails; make the CLI read the list at `head`, and the "only in the head revision" test fails.

Consumer-declaration: none -- no host file key or contract changes.
