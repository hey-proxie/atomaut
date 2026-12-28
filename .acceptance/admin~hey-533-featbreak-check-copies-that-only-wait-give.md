# HEY-533: copies of a break check that only wait make room for more, or give their cores back

While the copies of a break check together use under half of the cores it holds, it starts more of them on the same lease, and it gives back the cores it cannot use. Copies that compute are never more than the cores held, and the report names the test files that mostly wait.

The two Done-when lines are held by `more-copies.test.ts`, on a clock the test moves. On a host with a user systemd bus, `ATOMAUT_HOST_TESTS=1` runs the same with real scopes: `src/break-check/more-copies.host.e2e.test.ts`, about 3 minutes.

Acceptance:

```bash
node --import ./src/test-host/test-host-setup.ts --test src/break-check/more-copies.test.ts src/break-check/copy-use.test.ts src/break-check/copy-watch.test.ts src/break-check/held-cores.test.ts src/break-check/trials.test.ts src/break-check/table.test.ts src/break-check/runner.e2e.test.ts src/break-check/further-copies.e2e.test.ts src/break-check/in-copies.e2e.test.ts src/break-check/in-copies-unread.e2e.test.ts
```
