# A sent-back plan, a unit that is gone and a quoted branch are no failures (HEY-454)

A plan sent back to its planner is logged as info. Each board says which of its host's failed units are gone (not found and inactive), and the board that reads Grafana drops their items. A path, or a branch with a slash and a hyphen, that a line quotes no longer makes the line an error.

Acceptance:

```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/pool-ticket-text/pool-plan-send-back.test.ts src/ticket-mode/units-down/gone-units.test.ts src/ticket-mode/failure-alerts/removed-units.test.ts src/ticket-mode/units-down/units-down.test.ts src/monitoring/own-journal/own-journal.test.ts
```
