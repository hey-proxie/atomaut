The suite-slot-hold test's stub now publishes its `proceeded` file by writing a `.tmp` beside it and renaming it onto `proceeded`, so the file never exists empty and every `slot()` read after `proceeded()` sees the slot. Test-only: no product code changes.

Acceptance:
```bash
grep -n 'renameSync(' src/packaging/suite-slot-hold.test.ts
bash -c '! grep -nE "writeFileSync\(proceeded," src/packaging/suite-slot-hold.test.ts'
bash -c 'for i in $(seq 1 20); do npx rstest run --config scripts/rstest/rstest.config.ts src/packaging/suite-slot-hold.test.ts -t "proceeds with both slots held|a real run holding a slot" || exit 1; done'
```

Consumer-declaration: none -- a test file only.
