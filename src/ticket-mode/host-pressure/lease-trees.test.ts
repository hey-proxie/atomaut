/** HEY-584: the memory of a lease is what its holder's process tree holds, by cgroup, each counted once */
import assert from "node:assert/strict";
import { test } from "node:test";

import { madeHost } from "./lease-trees.test.support.ts";
import type { MadeHost } from "./lease-trees.test.types.ts";
import { leaseTrees } from "./lease-trees.ts";
import type { LeaseUses, TreeLease } from "./lease-trees.types.ts";

const MB = 1024 ** 2;
const SHELL = "/user.slice/shell.scope";
const OWN = "/runs.slice/agent-org-run-HEY_1-cmd-1.scope";
const RUN = "/runs.slice/agent-org-run-HEY_1-7.scope";
const PASS = "/app.slice/run-u1.scope";

const lease = (over: Partial<TreeLease> = {}): TreeLease => ({ id: "l1", pid: 10, unit: null, ...over });
const read = async (host: MadeHost, leases: readonly TreeLease[] = [lease()]) => leaseTrees(host.procs)(leases);

test("HEY-584: a scope elsewhere is counted whole, and a shared cgroup by the private memory of the lease's own processes", async () => {
  const host = shell();
  host.process(12, { ppid: 11, cgroup: PASS, anon: MB });
  host.cgroup(PASS, { current: 900 * MB, inactiveFile: 100 * MB, swap: 5 * MB, usec: 77 });
  assert.deepEqual(await read(host), { l1: { holder: { bytes: 42 * MB, swapBytes: MB }, outside: { bytes: 800 * MB, swapBytes: 5 * MB }, cpu: [{ cgroup: PASS, usec: 77 }], isElsewhere: true } });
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

/** What is counted outside of a pass of 30 MB of its own, in whose cgroup, or the one `at` below it, a stranger runs. */
async function besideStranger(at: string): Promise<number> {
  const host = withPass(9000 * MB, 30 * MB);
  host.process(99, { ppid: 1, cgroup: at, anon: 4000 * MB });
  if (at !== PASS) host.cgroup(at, { current: 4000 * MB });
  return outsideOf(await read(host));
}

test("HEY-584: a cgroup with a stranger in it, or below it, is read by the lease's own processes", async () => {
  assert.deepEqual(await Promise.all([PASS, `${PASS}/inner.scope`].map(besideStranger)), [30 * MB, 30 * MB]);
});

test("HEY-584: a helper that was adopted elsewhere after the cgroup was seen whole is still counted", async () => {
  const host = shell();
  host.process(12, { ppid: 11, cgroup: PASS, anon: MB });
  host.process(13, { ppid: 12, cgroup: PASS, anon: MB });
  host.cgroup(PASS, { current: 800 * MB });
  const trees = leaseTrees(host.procs);
  const counted = async (): Promise<number> => {
    const uses = await trees([lease()]);
    return outsideOf(uses);
  };
  assert.equal(await counted(), 800 * MB);
  host.process(13, { ppid: 1, cgroup: PASS, anon: MB });
  assert.equal(await counted(), 800 * MB, "one helper adopted");
  host.end(12);
  assert.equal(await counted(), 800 * MB, "no descendant left in it");
  host.end(13);
  host.remove(PASS);
  assert.equal(await counted(), 0, "gone");
});

test("HEY-584: a holder under another holder has its own processes, and a lease's scope is that lease's", async () => {
  const host = shell();
  host.process(20, { ppid: 11, cgroup: SHELL, anon: 7 * MB });
  host.process(21, { ppid: 20, cgroup: PASS, anon: MB });
  host.process(22, { ppid: 11, cgroup: OWN, anon: MB });
  host.cgroup(PASS, { current: 300 * MB });
  host.cgroup(OWN, { current: 600 * MB });
  const uses = await read(host, [lease(), lease({ id: "l2", pid: 20 }), lease({ id: "l3", pid: 900, unit: "agent-org-run-HEY_1", scope: "agent-org-run-HEY_1-cmd-1.scope" })]);
  assert.equal(outsideOf(uses), 0);
  assert.equal(holderOf(uses), 42 * MB);
  assert.deepEqual([holderOf(uses, "l2"), outsideOf(uses, "l2")], [7 * MB, 300 * MB]);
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

test("HEY-584: the processes under a parked lease's holder are not counted to the lease above it", async () => {
  const host = shell();
  host.process(20, { ppid: 11, cgroup: SHELL, anon: 7 * MB });
  host.process(21, { ppid: 20, cgroup: PASS, anon: MB });
  host.cgroup(PASS, { current: 300 * MB });
  const uses = await read(host, [lease(), lease({ id: "l2", pid: 20, parked: { jobs: 1, memoryBytes: 1 } })]);
  assert.deepEqual([holderOf(uses), outsideOf(uses), uses.l2], [42 * MB, 0, undefined]);
});

/** What is read of a pass of 800 MB whose `path` fails with `code`. */
async function readFailing(path: string, code: string): Promise<LeaseUses> {
  const host = withPass(800 * MB);
  host.fail(path, code);
  return read(host);
}

test("HEY-584: a process or cgroup that ends during the look is left out, not unread", async () => {
  const gone = ["/proc/12/stat", "/proc/12/cgroup", "/proc/11/status", `/sys/fs/cgroup${PASS}/cgroup.procs`];
  const uses = await Promise.all(gone.map((path) => readFailing(path, "ESRCH")));
  assert.deepEqual(uses.map((each) => "unread" in each.l1), gone.map(() => false));
});

test("HEY-584: a cgroup with no memory controller is read by its processes", async () => {
  const host = withPass(undefined, 30 * MB);
  assert.equal(outsideOf(await read(host)), 30 * MB);
});

test("HEY-584: what is refused makes the use unread, never 0: /proc, a descendant's cgroup or figures", async () => {
  const refused = ["/proc", "/proc/10/stat", "/proc/12/cgroup", "/proc/11/status", `/sys/fs/cgroup${PASS}/cgroup.procs`, `/sys/fs/cgroup${PASS}/memory.current`];
  const uses = await Promise.all(refused.map((path) => readFailing(path, "EACCES")));
  assert.deepEqual(uses, refused.map(() => ({ l1: { unread: true } })));
});

test("HEY-584: a stranger's refused stat costs nothing, and a fork after /proc was listed leaves the cgroup whole", async () => {
  const host = withPass(800 * MB);
  host.process(98, { ppid: 1, cgroup: SHELL, anon: MB });
  host.fail("/proc/98/stat", "EPERM");
  host.process(13, { ppid: 12, cgroup: PASS, anon: MB, isListed: false });
  assert.equal(outsideOf(await read(host)), 800 * MB);
});

/** What is read outside of a pass of 800 MB in whose cgroup a process runs that `/proc` did not list, and whose `stat` fails with `code`. */
async function besideUnlisted(code: string): Promise<number> {
  const host = withPass(800 * MB);
  host.process(97, { ppid: 1, cgroup: PASS, anon: MB, isListed: false });
  host.fail("/proc/97/stat", code);
  return outsideOf(await read(host));
}

test("HEY-584: an unlisted process that has ended leaves the cgroup whole, and one that is refused does not", async () => {
  assert.deepEqual(await Promise.all(["ENOENT", "EPERM"].map(besideUnlisted)), [800 * MB, MB]);
});

const figureOf = (uses: LeaseUses, id: string, where: "holder" | "outside"): number => {
  const use = uses[id];
  assert.ok(use === undefined || !("unread" in use));
  return use?.[where].bytes ?? 0;
};
const holderOf = (uses: LeaseUses, id: string = "l1"): number => figureOf(uses, id, "holder");
const outsideOf = (uses: LeaseUses, id: string = "l1"): number => figureOf(uses, id, "outside");

/** A shell whose command runs in the pass's cgroup, holding `anon` of private memory, in a cgroup that holds `current`, or has no memory controller. */
function withPass(current: number | undefined, anon: number = MB): MadeHost {
  const host = shell();
  host.process(12, { ppid: 11, cgroup: PASS, anon });
  host.cgroup(PASS, current === undefined ? {} : { current });
  return host;
}

/** A person's shell: its bash (pid 2), the holder `10` in it, and a waiting script `11`. */
function shell(): MadeHost {
  const host = madeHost();
  host.process(2, { ppid: 1, cgroup: SHELL, anon: 500 * MB });
  host.process(10, { ppid: 2, cgroup: SHELL, anon: 40 * MB });
  host.process(11, { ppid: 10, cgroup: SHELL, anon: 2 * MB, swap: MB });
  return host;
}

test("HEY-612: a lease whose holder sits in its run's `commands` group is never charged with another command's memory, though it was alone there before", async () => {
  const commands = `${RUN}/commands`;
  const host = madeHost();
  host.process(10, { ppid: 1, cgroup: commands, anon: 40 * MB });
  host.cgroup(commands, { current: 500 * MB });
  const trees = leaseTrees(host.procs);
  const alone = await trees([lease()]);
  assert.deepEqual([holderOf(alone), outsideOf(alone)], [40 * MB, 0], "its own processes, not the group");
  host.process(99, { ppid: 1, cgroup: commands, anon: 3000 * MB });
  const beside = await trees([lease()]);
  assert.deepEqual([holderOf(beside), outsideOf(beside)], [40 * MB, 0]);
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

test("HEY-603: a cgroup elsewhere that is shared, or has no CPU figure, marks the use, and a shared cgroup of the holder does not", async () => {
  const shared = withPass(800 * MB);
  shared.process(99, { ppid: 1, cgroup: PASS, anon: MB });
  const own = withPass(800 * MB);
  assert.deepEqual(await Promise.all([shared, withPass(undefined), own].map(isMarked)), [true, true, false]);
  assert.ok(holderOf(await read(own)) > 0, "the holder's shell is shared");
});

test("HEY-612: the run of a lease with no scope does not hold what runs in another lease's scope", async () => {
  const host = madeHost();
  host.process(10, { ppid: 1, cgroup: `${RUN}/commands`, anon: 40 * MB });
  host.process(11, { ppid: 10, cgroup: OWN, anon: 7 * MB });
  host.cgroup(OWN, { current: 600 * MB });
  const uses = await leaseTrees(host.procs)([lease({ unit: "agent-org-run-HEY_1" }), lease({ id: "l2", pid: 900, unit: "agent-org-run-HEY_1", scope: "agent-org-run-HEY_1-cmd-1.scope" })]);
  assert.deepEqual(uses.l1 && "inRun" in uses.l1 ? uses.l1.inRun : uses.l1, { bytes: 40 * MB, swapBytes: 0 });
});
