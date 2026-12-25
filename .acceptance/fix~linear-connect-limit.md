A call to Linear gives each of the host's addresses but the last 2.5 s to accept the connection, not Node's 250 ms, so a lost first packet (sent again after 1 s) no longer fails the call with `ETIMEDOUT`. A comment or a claim on an open ticket that was archived takes it out of the archive first; a closed or a deleted one stays there. A reopened ticket that was marked as gone gets its readings, and readings the tracker refuses stop being owed once the ticket is completed again.

Acceptance:
```bash
set -euo pipefail
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/checkout/fresh-fetch.test.ts plugins/linear/archive.test.ts src/ticket-mode/reliability/sweep.test.ts src/install/migration/migrate-host.test.ts
```
