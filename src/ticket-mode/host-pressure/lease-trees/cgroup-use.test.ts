// @ts-check
/** HEY-584: whether a cgroup is a lease's whole, and what is counted of it */
import assert from "node:assert/strict";
import { test } from "node:test";

import { madeHost } from "../lease-trees.test.support.ts";
import { leaseTrees } from "../lease-trees.ts";
import { holderOf, lease, MB, outsideOf, PASS, read, RUN, SHELL, shell, withPass } from "./shell-host.test.support.ts";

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

test("HEY-584: a cgroup with no memory controller is read by its processes", async () => {
  const host = withPass(undefined, 30 * MB);
  assert.equal(outsideOf(await read(host)), 30 * MB);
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
