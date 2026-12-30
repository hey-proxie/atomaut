`messaging:selftest` sends one made-up message, judges it and prints the result, as before. It takes no flag: `--tick` is refused, as any other flag is. A run through the real queue, with no seat to take the message, ends with exit code 1 and names the queue stage.

Acceptance:
```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/messaging/selftest/selftest.test.ts src/messaging/ledger/ledger-path.test.ts src/lib/versions/tool-version-in-version-folder.test.ts
```
