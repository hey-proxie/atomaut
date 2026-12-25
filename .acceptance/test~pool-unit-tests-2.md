No unit test file in the `pool*` folders of `src/ticket-mode` starts a program any more. What needs a real git, herdr, shell or node there is in files named `*.e2e.test.ts`, at most 45 programs each. The pool names no program of its own for two more reads, the clones' `origin` and the fleet client's status: whoever makes a pool hands them in, and the server hands in the ones it used before. The tool's own version is the one exception: a pool that is not given it still asks `git` in the tool's checkout, as before.

Acceptance:
```bash
set -euo pipefail
npx tsc --noEmit -p .
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool/git-stand-in.e2e.test.ts src/ticket-mode/pool/stacked-repo-stand-in.e2e.test.ts src/ticket-mode/pool/blocker-pulls-and-stacked-runs.test.ts src/ticket-mode/pool/pool-restack.test.ts src/ticket-mode/reviewer-port/reviewer-port.test.ts src/packaging/spawn-limits-ratchet.test.ts
```
