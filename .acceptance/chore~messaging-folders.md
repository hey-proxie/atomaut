The files of `src/messaging` that sat loose are in folders by module: answers, asks, ledger, providers, replies, selftest and watch. A move and nothing else: contents change only where they name a path. `watch.ts` and `listen.ts` stay, because installed services start them by path, and so do the listener's own files, because two of their tests scan the folder they are in.

Acceptance:
```bash
set -euo pipefail
npx tsc --noEmit -p .
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/messaging src/packaging/project-vocabulary.test.ts src/packaging/messaging-units-start.test.ts
```
