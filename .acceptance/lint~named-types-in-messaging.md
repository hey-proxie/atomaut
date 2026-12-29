Messaging and the Telegram plugin hold no `any`. A ledger line is `LedgerLine`, whose fields are there or left out: a `null` in the file is dropped once, where the line is read, and the file is written byte for byte as before. The few readers that tell a `null` from a missing field (notice retries, replay ids, receipt matching and the self-test's printed line) ask `asWritten`. `MessagingCapabilities.maxText` is required, as the conformance suite already demanded, and `runProviderConformance` takes `unknown`. Three things differ, all on input that failed before: a ledger line of only `null` is refused by name, a `getUpdates` body that is no object gives the usual `getUpdates failed`, and a `null` answer of GitHub's throws a `TypeError` with other words. No test is removed or renamed.

Acceptance:

```bash
set -euo pipefail
node scripts/lint.ts
node_modules/.bin/tsc --noEmit -p tsconfig.json
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/messaging/ledger/ledger-nulls.test.ts src/messaging/listen/notices.test.ts src/messaging/inbound.test.ts src/messaging/inbound-events.test.ts src/messaging/ledger/record.test.ts
```
