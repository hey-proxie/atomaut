`desk.ts`, which gives each command its cores and memory, is split by responsibility and keeps its path. `Desk` keeps its public methods. The code is moved, not rewritten, except where this list says so. The leases, and those who wait, were fields that every method could write. Each has one owner now, and the other parts go through it. A lease that ends is told to the parked leases by a callback, in the order it was before. A sweep still changes the leases twice without telling anyone of a change, as before: that is what `LeaseBook.swept` is for. No test moved: each drives the whole desk through its public methods. No test is removed or renamed.

Acceptance:

```bash
set -euo pipefail
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts 
```
