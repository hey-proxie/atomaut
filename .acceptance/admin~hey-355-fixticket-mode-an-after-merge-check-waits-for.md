# HEY-355: a merge commit the running version holds reads as installed

A merge into the tool's own repository is installed when an `.acceptance` file names the ticket, or when the history of the version the board runs holds the merge commit its run log records. A history that cannot be read keeps the file's answer, and the board's log says why once. The hold on a recurring wait asks by the same merge commit, or by the acceptance file when there is no commit or no readable history, and never by pull request number.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/after-merge src/ticket-mode/reliability src/ticket-mode/unrouted-waits
```
