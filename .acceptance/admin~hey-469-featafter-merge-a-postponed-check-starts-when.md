HEY-469, step 1 of 2: a merge into another repository counts as installed once a release of that repository holds its merge commit, not after a fixed hour. A repository with no releases, or a read that fails, keeps the hour.

Acceptance:
```bash
node --import ./src/test-host/test-host-setup.ts --test plugins/github/workflow-runs/release-commits.test.ts src/ticket-mode/after-merge/release-reading.test.ts src/ticket-mode/after-merge/installed.test.ts src/ticket-mode/pool/checks/pool-check-release.test.ts src/plugins/fakes/code-host-releases.test.ts
```
