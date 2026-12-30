`check:changed` now selects a test that reads the tree through a wrapper module under `src/packaging/`, so a new test file runs `git-spawn-classification.test.ts` and `gh-call-ratchet.test.ts`.

Acceptance:
```bash
node --import ./src/test-host/test-host-setup.ts --test src/packaging/check-changed/check-changed-tree-wrappers.test.ts
printf 'ee4af5ec7dcd2bf31d525b27fd0bce4a7e488624 src/packaging/git-spawn/git-spawn-classification.test.ts\n' > "${TMPDIR:-/tmp}/hey-604-must-select.txt"
node scripts/selection-bench.ts --must-select "${TMPDIR:-/tmp}/hey-604-must-select.txt"
```

Mutation: make `treeReadingModules` return `TREE_READER_MODULES` alone, and "a new test file selects the git-spawn census and the gh call ratchet" fails.

Consumer-declaration: none -- only the repository's own test selection changes; no package behaviour, host file key or contract.
