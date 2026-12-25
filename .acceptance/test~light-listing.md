A test run reads git's lists of the tree once, and a unit test file whose code asks for them is answered from that record and starts no `git`. The record answers for the run's project checkout and its working directory only: any other repository, and any pathspec that is not one plain folder, is still asked of git. A test's own stand-in wins over the record, an end-to-end test file gets no record, and a run started inside a counted run records nothing.

Acceptance:

```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/test-host/tree-listing.test.ts src/test-host/tree-listing.e2e.test.ts src/region-paths/project-tree.e2e.test.ts src/packaging/spawn-limits-ratchet.test.ts src/packaging/test-spawns-ratchet.test.ts
```
