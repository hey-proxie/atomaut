The shared test fixture (`src/lib/temporary-fixture.ts`) reads each directory after removing it. One that is still there is reported by the hook that removed it, so the test that made it fails by name.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/lib/temporary-fixture.test.ts src/lib/temporary-fixture.e2e.test.ts
```

Mutation: remove the `assertGone(directory)` call, and the "still there" case and the end-to-end case fail.

Consumer-declaration: none -- no host file key or contract changes; only the test fixture.
