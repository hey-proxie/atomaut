Deletes `work:wake` and `spawn:cycles` and the code only they used. `prompt:session` now refuses an order for a busy session when nothing would deliver it later, and still queues one for the liaison. The first command runs the tests of that change, of its callers and of the chat listener's queue; the last lines fail if a command or a deleted module comes back.

Acceptance:

```bash
set -euo pipefail
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/packaging/prompt-session src/packaging/seat-orders src/sessions src/seat src/messaging/converse src/messaging/asks src/crash-recover.test.ts src/crash-recover.e2e.test.ts
for f in src/wake.ts src/commands/wake-cli.ts src/decision-run/apply.ts src/ci/ci-failure-class.ts src/untiered-ready-rows.ts; do test ! -e "$f"; done
for c in work:wake spawn:cycles; do if grep -q "\"$c\":" src/commands.ts; then echo "$c is back"; exit 1; fi; done
```
