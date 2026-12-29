A run idle on outside work with a merged pull request of its step holds only its unmerged files, so the ticket queued behind it starts by itself; it takes the files back when it wakes, and no two runs edit one at once (HEY-595).

Acceptance:
```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/file-release/two-cases.test.ts src/ticket-mode/file-release/read.test.ts src/ticket-mode/file-release/take-back.test.ts src/ticket-mode/file-release/pool-pass.test.ts src/ticket-mode/file-release/unmerged.e2e.test.ts src/ticket-mode/file-release/unmerged-merged.e2e.test.ts src/ticket-mode/file-release/unmerged-again.e2e.test.ts src/ticket-mode/file-release/unmerged-stash.e2e.test.ts src/ticket-mode/hook/released-files.e2e.test.ts src/ticket-mode/board-view/file-release.test.ts src/ticket-mode/file-release/file-wait-and-figures.test.ts
```

Consumer-declaration: none -- no host file key or contract changes.
