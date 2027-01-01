# HEY-689: the check for removed tests follows a test's other names

A test called through a constant of the same file is read as a test. A missing title that its file still holds is reported as still written, not gone. A pull request held for paperwork is read again by a new release.

Acceptance:
```bash
node --import ./src/test-host/test-host-setup.ts --test src/test-titles/read-titles.test.ts src/test-titles/test-titles-cli.test.ts src/ticket-mode/paperwork/misses.test.ts src/ticket-mode/paperwork/gate.test.ts
```
