`atomaut doctor` gains a `test programs` row (HEY-238). On a host with a clone whose `package.json` is named `atomaut`, it warns when `jq` is not on PATH (atomaut's tests that run it skip there and only CI runs them), and is `ok` with the path when it is. It never fails, `doctor --fix` leaves the install to a person (`access`), and a host with no atomaut clone gets no row. Installing `jq` on ai-server is not done here.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/install/doctor-test-programs.test.ts src/install/doctor.test.ts
```

Consumer-declaration: none -- one new doctor row; no host file, key or contract changes.
