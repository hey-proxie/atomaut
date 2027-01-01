# Board and UI tests that go red by chance wait for a signal (HEY-665)

Tests and one test picture only. The tunnel test's refused forward never asks for a permitted port, the step-2 merge test and the Lessons draw report wait for the state they assert about, a timed-out wait for the
suite-slot watcher says what `/proc` still showed, and the 1180x820 Plugins picture is retaken.

Acceptance:
```bash
set -euo pipefail
npx rstest run --config scripts/rstest/rstest.config.ts src/monitoring/tunnel-ports/free-port-beside.test.ts src/packaging/slot-ceiling/slot-ceiling.test.ts src/ticket-mode/pool/terminals/talk-and-after-merge.test.ts
npx eslint src/monitoring/tunnel.host.test.ts src/monitoring/tunnel-ports src/packaging/slot-ceiling src/ticket-mode/pool/terminals/talk-and-after-merge.test.ts ui/test/draws
pnpm ui:build
pnpm --dir ui exec rstest run --config rstest.config.ts test/draws/draw-report.page.test.ts
```
