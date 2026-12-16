HEY-128: `check:changed` now reads a `.tsx` or `.jsx` file with JSX. An import written below JSX text that holds a backtick is an edge of the import graph again, so the tests that reach a changed file through that file are selected. The tree-reader rule parses such a file as TSX too, so a directory listing below the same text is seen; that half is latent, because no suite runs a `.test.tsx` today.

On the base, the two new JSX cases fail (`[]`, and `false` for the listing). The two `.ts` cases pass there and here.

Acceptance:
```bash
node --import ./src/test-host-setup.ts --test src/lib/blank-comments-callers.test.ts src/packaging/check-changed-selection.test.ts
grep -F 'jsx: isJsxFile(path)' scripts/rstest/import-graph.ts
```
