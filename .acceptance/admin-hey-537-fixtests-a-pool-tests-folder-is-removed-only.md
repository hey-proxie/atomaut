Step 2 of HEY-537. Every piece of work a pool starts and does not wait for is registered where it is started, the pool tests wait for that register instead of counting turns of the event loop, and `pool-turn-counts.test.ts` fails on a pool test that counts them again.

Acceptance:
```bash
node --import ./src/test-host/test-host-setup.ts --test src/packaging/source-guards/pool-turn-counts.test.ts src/ticket-mode/pool/work-under-way.test.ts src/ticket-mode/pool-settle/pool-settled-fixture.test.ts src/ticket-mode/pool/plans/merged-step-end.test.ts src/ticket-mode/short-run-turn/fill.test.ts
```
