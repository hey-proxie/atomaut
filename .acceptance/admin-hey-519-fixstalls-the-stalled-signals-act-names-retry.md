# HEY-519: a stalled run's act names only calls the board takes

A stalled queued, starting or running run's `act` no longer names `retry` or `respond`, which the board refuses for those runs. It names `remove` (with no pull request open), `pane` and `pane_input`, or `stop`. A run between passes names `queue` and `dismiss`, not `talk`; a stalled pull request names `respond` only where the board takes it.

Acceptance:

```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/stalls/act-is-accepted.test.ts
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/stalls/detect.test.ts
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/operator/items.test.ts
```
