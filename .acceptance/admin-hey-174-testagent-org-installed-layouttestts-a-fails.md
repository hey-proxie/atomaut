The installed-layout fixture project declares its runtime overrides in `pnpm-workspace.yaml`, which pnpm 10 and pnpm 12 both read, and no longer in `package.json`'s `pnpm` field, which pnpm 12 ignores. A new test reads the fixture's `pnpm-lock.yaml` and asserts it carries every override, so a pnpm that ignores them fails instead of passing from a warm store.

Acceptance:
```bash
npm exec -- rstest run --config scripts/rstest/rstest.config.ts src/packaging/installed-layout.test.ts
```

Mutation: write the overrides back into `package.json`'s `pnpm` field and the lockfile test fails on pnpm 12.29.0.

Consumer-declaration: none -- test fixture only.
