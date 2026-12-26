The acceptance check judges a test by running it, not by what its imports could reach, and reads no `no-token` comment.

Acceptance:

```bash
set -euo pipefail
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/packaging/acceptance-commands/named-test-files.test.ts src/packaging/acceptance-commands/closure-requirements.test.ts src/packaging/acceptance-commands/corpus-and-token-declarations.test.ts src/packaging/acceptance-commands/declaration-headers.test.ts src/packaging/acceptance-commands/declared-history-and-remedies.test.ts src/packaging/acceptance-commands/executed-nothing.test.ts src/packaging/acceptance-commands/hand-run.test.ts src/packaging/acceptance-commands/whole-suite-commands.test.ts src/lib/source-reading/blank-comments-gh-readers.test.ts src/packaging/row-file/warnings.test.ts
```
