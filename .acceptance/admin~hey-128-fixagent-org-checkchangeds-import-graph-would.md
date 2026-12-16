HEY-128: `check:changed`'s import graph now reads a `.tsx` or `.jsx` file with JSX, so a backtick in an element's text no longer blanks a later import. The tree-reader rule parses such a file as TSX too. The type-only import pattern matches one import clause only, so the words `import type` in JSX text do not take the statement below them with it.

Nothing is affected today: no `.tsx` or `.jsx` file is tracked under `src/`, `plugins/` or `scripts/`, and no suite runs a `.test.tsx`.

On the base, the `.tsx`/`.jsx` import case, the `.tsx` listing case and the `alias.ts` assertion of the `import type` case fail. The cases for `.ts` files and type-only forms pass there and here.

Acceptance:
```bash
node --import ./src/test-host-setup.ts --test src/lib/blank-comments-callers.test.ts src/packaging/check-changed-selection.test.ts
grep -F 'jsx: isJsxFile(path)' scripts/rstest/import-graph.ts
```
