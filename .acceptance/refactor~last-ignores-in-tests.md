No test, fixture or page test carries a lint ignore any more, except `src/ticket-mode/host-pressure/ramp.host.test.ts`, whose one ignore goes with #3066. Every test keeps its title and what it checks.

Acceptance:

```bash
set -euo pipefail
npx rstest run --config scripts/rstest/rstest.config.ts src/lib/source-reading/blank-comments-callers.test.ts src/lib/source-reading/blank-comments-gh-readers.test.ts src/specs/spec-lint.test.ts src/messaging/inbound-brand.test.ts src/trace-publish-serve.test.ts
if git grep -n 'eslint-disable' -- ui 'src/*.test.ts' 'plugins/*.test.ts' src/lib/source-reading ':!src/ticket-mode/host-pressure/ramp.host.test.ts'; then exit 1; fi
```
