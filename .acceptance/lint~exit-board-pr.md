The board's commands answer their exit code: a command's function returns its code, or throws a `CommandStopError` with the reason and the code, and only its entry file ends the process.

Every command ends with the same code and the same words on the same stream as before, with the exceptions named here.

- `board-discussion`, `board-document` and `board-report` end when they have no work left, where some of their endings were forced. All they do is synchronous.
- Publishing, posting and the Chrome refusal need a real GitHub or a written summary, and were read, not compared.
- A crash that nobody expected shows the entry file's `await` in its stack.

Acceptance:

```bash
set -euo pipefail
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/accounts/account-limit-message.test.ts src/accounts/account-limit.test.ts src/accounts/token-audit.test.ts src/board-document/board-markdown.test.ts src/board-document/body-word-cap.test.ts src/board-document/pdf/chrome-binary.test.ts src/board-report/edition-posting.test.ts src/board-report/tool-version-line.test.ts src/board/board-truth-audit.test.ts src/lib/processes/command-end.test.ts src/packaging/board/board-appendix-gate-kind.test.ts src/packaging/board/board-appendix-gate-record.test.ts src/packaging/board/board-discussion.test.ts src/packaging/board/board-gate-source.test.ts src/packaging/board/board-liveness.test.ts src/packaging/board/board-outside-commands.test.ts src/packaging/board/board-outside.test.ts src/packaging/board/board-report-smoke.test.ts src/packaging/board/board-reported-data-integrity.test.ts src/packaging/board/board-status-health.test.ts src/packaging/board/board-summary-check.test.ts
```
