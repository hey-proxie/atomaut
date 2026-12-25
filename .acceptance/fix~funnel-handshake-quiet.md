A journal line of `tailscaled.service` that says a tailnet peer hung up before its TLS handshake (`EOF`, from an address of Tailscale's own range) is counted as info, by Vector and by the board's own reading of its journal alike. Any other handshake failure, and the same words from another unit, stay errors.

Acceptance:
```bash
set -euo pipefail
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/monitoring/own-journal/own-journal.test.ts src/monitoring/vector.host.test.ts
```
