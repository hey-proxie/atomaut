/** HEY-584: the memory of a lease is what its holder's process tree holds, by cgroup, each counted once */
import assert from "node:assert/strict";
import { test } from "node:test";

import { madeHost } from "./lease-trees.test.support.ts";
import type { MadeHost } from "./lease-trees.test.types.ts";
import { leaseTrees } from "./lease-trees.ts";
import { holderOf, lease, MB, outsideOf, OWN, PASS, read, RUN, shell, withPass } from "./lease-trees/shell-host.test.support.ts";

test("HEY-584: a scope elsewhere is counted whole, and a shared cgroup by the private memory of the lease's own processes", async () => {
  const host = shell();
  host.process(12, { ppid: 11, cgroup: PASS, anon: MB });
  host.cgroup(PASS, { current: 900 * MB, inactiveFile: 100 * MB, swap: 5 * MB, usec: 77 });
  assert.deepEqual(await read(host), { l1: { holder: { bytes: 42 * MB, swapBytes: MB }, outside: { bytes: 800 * MB, swapBytes: 5 * MB }, cpu: [{ cgroup: "/user.slice/shell.scope", usec: 0 }, { cgroup: PASS, usec: 77 }], isElsewhere: true } });
});

test("HEY-616: a shared cgroup's CPU time is that of the lease's own processes and the children they reaped", async () => {
  const host = madeHost();
  const shell = "/user.slice/shell.scope";
  host.process(10, { ppid: 1, cgroup: shell, anon: MB, ticks: 3 });
  host.process(11, { ppid: 10, cgroup: shell, anon: MB, ticks: 200 });
  host.process(99, { ppid: 1, cgroup: shell, anon: MB, ticks: 5000 });
  const uses = await leaseTrees(host.procs)([lease({})]);
  assert.deepEqual(uses.l1 && "cpu" in uses.l1 ? uses.l1.cpu : uses.l1, [{ cgroup: shell, usec: 2_030_000 }]);
});

test("HEY-584: two scopes are added up, and a cgroup below a counted one is not counted again", async () => {
  const host = shell();
  host.process(12, { ppid: 11, cgroup: PASS, anon: MB });
  host.process(13, { ppid: 12, cgroup: `${PASS}/inner.scope`, anon: MB });
  host.process(14, { ppid: 11, cgroup: "/app.slice/run-u2.scope", anon: MB });
  host.cgroup(PASS, { current: 900 * MB });
  host.cgroup(`${PASS}/inner.scope`, { current: 300 * MB });
  host.cgroup("/app.slice/run-u2.scope", { current: 100 * MB });
  assert.equal(outsideOf(await read(host)), 1000 * MB);
});

test("HEY-584: for a lease with a scope the budget run process in the run's scope is left out", async () => {
  const host = madeHost();
  host.process(10, { ppid: 1, cgroup: RUN, anon: 40 * MB });
  host.process(11, { ppid: 10, cgroup: OWN, anon: MB });
  host.process(12, { ppid: 11, cgroup: PASS, anon: MB });
  host.cgroup(PASS, { current: 800 * MB });
  const scoped = lease({ unit: "agent-org-run-HEY_1", scope: "agent-org-run-HEY_1-cmd-1.scope" });
  assert.deepEqual([holderOf(await read(host, [scoped])), outsideOf(await read(host, [scoped]))], [0, 800 * MB]);
});

test("HEY-584: for a run's lease with no scope, the run's scopes are left to the run's growth", async () => {
  const host = madeHost();
  host.process(10, { ppid: 1, cgroup: RUN, anon: 40 * MB });
  const unscoped = lease({ unit: "agent-org-run-HEY_1" });
  const alone = await read(host, [unscoped]);
  assert.deepEqual(alone.l1, { holder: { bytes: 0, swapBytes: 0 }, outside: { bytes: 0, swapBytes: 0 }, cpu: [], isElsewhere: false, inRun: { bytes: 40 * MB, swapBytes: 0 }, isRunOnly: true });
  host.process(12, { ppid: 10, cgroup: PASS, anon: MB });
  host.cgroup(PASS, { current: 800 * MB });
  assert.deepEqual([holderOf(await read(host, [unscoped])), outsideOf(await read(host, [unscoped]))], [0, 800 * MB]);
});

test("HEY-584: a parked or a detached lease has no tree", async () => {
  const host = shell();
  assert.deepEqual(await read(host, [lease({ parked: { jobs: 1, memoryBytes: 1 } }), lease({ id: "l2", detached: true })]), {});
});

test("HEY-612: the `commands` group of a lease's run is the run's: a lease with no scope counts none of it as what it uses", async () => {
  const commands = `${RUN}/commands`;
  const host = madeHost();
  host.process(10, { ppid: 1, cgroup: commands, anon: 40 * MB });
  host.cgroup(commands, { current: 500 * MB });
  const uses = await leaseTrees(host.procs)([lease({ unit: "agent-org-run-HEY_1" })]);
  assert.deepEqual(uses.l1 && "isRunOnly" in uses.l1 ? [uses.l1.isRunOnly, uses.l1.inRun] : uses.l1, [true, { bytes: 40 * MB, swapBytes: 0 }]);
});

/** Whether the use of the lease on `host` is marked as leaving CPU time out. */
async function isMarked(host: MadeHost): Promise<boolean> {
  const { l1 } = await read(host);
  assert.ok(!("unread" in l1));
  return l1.isCpuPartial === true;
}

test("HEY-616: a cgroup elsewhere with no CPU figure marks the use, and a shared one does not", async () => {
  const shared = withPass(800 * MB);
  shared.process(99, { ppid: 1, cgroup: PASS, anon: MB });
  const unfigured = withPass(800 * MB);
  unfigured.cgroup(PASS, { current: 800 * MB, usec: "unfigured" });
  assert.deepEqual(await Promise.all([shared, unfigured, withPass(800 * MB)].map(isMarked)), [false, true, false]);
});

test("HEY-612: the run of a lease with no scope does not hold what runs in another lease's scope", async () => {
  const host = madeHost();
  host.process(10, { ppid: 1, cgroup: `${RUN}/commands`, anon: 40 * MB });
  host.process(11, { ppid: 10, cgroup: OWN, anon: 7 * MB });
  host.cgroup(OWN, { current: 600 * MB });
  const uses = await leaseTrees(host.procs)([lease({ unit: "agent-org-run-HEY_1" }), lease({ id: "l2", pid: 900, unit: "agent-org-run-HEY_1", scope: "agent-org-run-HEY_1-cmd-1.scope" })]);
  assert.deepEqual(uses.l1 && "inRun" in uses.l1 ? uses.l1.inRun : uses.l1, { bytes: 40 * MB, swapBytes: 0 });
});

test("HEY-676: a run's bare scope is the run's and is never counted whole: a lease with no scope counts only its own processes in it", async () => {
  const bare = RUN.replace(/-(\d+)\.scope$/, "-bare-$1.scope");
  assert.notEqual(bare, RUN);
  const host = madeHost();
  host.process(10, { ppid: 1, cgroup: bare, anon: 40 * MB });
  host.cgroup(bare, { current: 500 * MB });
  const uses = await leaseTrees(host.procs)([lease({ unit: "agent-org-run-HEY_1" })]);
  assert.deepEqual(uses.l1 && "isRunOnly" in uses.l1 ? [uses.l1.isRunOnly, uses.l1.inRun] : uses.l1, [true, { bytes: 40 * MB, swapBytes: 0 }]);
});
