A folder of results no longer holds one run behind another (HEY-319): `tickets.neverHold` names paths that never hold a run, a plan's claim on another ticket's own folder is ignored and the planner told once, and a queued run's reservation covers files only.

Acceptance:
```bash
node --import ./src/test-host-setup.ts --test src/ticket-mode/never-hold/overlap.test.ts src/ticket-mode/never-hold/setting.test.ts src/ticket-mode/hook-claims.test.ts src/ticket-mode/plan-claims-settle.test.ts src/ticket-mode/overlap-reserve.test.ts src/ticket-mode/path-claims.test.ts
```
