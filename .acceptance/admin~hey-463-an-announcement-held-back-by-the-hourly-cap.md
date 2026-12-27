An event the messenger's hourly cap holds back now goes in a digest for its own audience (HEY-463). Asks go to the chairman's chat, one line each, as before. Announcements go to the announcement destination with every line. A held event is not counted as told until its digest has gone.

Acceptance:
```bash
set -euo pipefail
npx rstest run --config scripts/rstest/rstest.config.ts src/messaging/core-digest.test.ts src/messaging/core-composers.test.ts src/messaging/watch/watch-exit.test.ts src/ticket-mode/readings/announce.test.ts
```
