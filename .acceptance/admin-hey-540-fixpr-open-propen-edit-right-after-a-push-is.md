`pr:open` reads a pull request's head, and another repository's branch head, past the `gh` wrapper's read cache, so an `edit` right after a push is not refused on the old head. `pr-open-fresh-head.e2e.test.ts` runs the real wrapper with its cache on over a stub `gh-real`.

Acceptance:
```bash
node --import ./src/test-host/test-host-setup.ts --test src/packaging/pr-open/pr-open-fresh-head.e2e.test.ts
```
