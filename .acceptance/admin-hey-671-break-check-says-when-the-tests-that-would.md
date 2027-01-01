break-check reads the tests that a run without a fault skipped, from a report or from the output of `node --test`, rstest and unittest, and says them beside `NOT CAUGHT`.

Acceptance:
```bash
for f in one-run/output-verdict verdict trials table journal break-check-skipped.e2e; do node --import ./src/test-host/test-host-setup.ts --test "src/break-check/$f.test.ts" || exit 1; done
```

Consumer-declaration: none -- no file a host or project declares changes.
