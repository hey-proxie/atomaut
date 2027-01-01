A new ADR must take an unused number and an `rm` written in an instruction must be guarded, each held by a test; `check:changed` runs the tests that list a changed `docs/` folder (HEY-639, step 3 of 3).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/packaging/instruction-gaps src/packaging/check-changed/check-changed-selection.test.ts src/install/instruction-audit
```

Mutation: in `pageReaders` (`scripts/rstest/select-tests.ts`) return no reader, and `HEY-639: a changed page under docs/ selects the tests that list its folder` fails.
