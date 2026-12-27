The pressure watch and the read notice keep an ended child's bytes owed until its process entry has gone, so a parent that reaps it late is not charged what it moved before the hold (HEY-479). A parent that never reaps is charged its own bytes, one that ignores SIGCHLD loses at most the looks that settle its child, and the read notice passes frozen runs as the watch does.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/host-pressure/late-reap.test.ts src/ticket-mode/host-pressure/read-notice.test.ts
```

Mutation: in `Hold.#takeReaped`, take every owed child as gone (ignore `standing`) and the late-reap cases fail.

Consumer-declaration: none -- no host file key or contract changes.
