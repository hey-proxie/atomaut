// @ts-check
/** HEY-584: which processes are in each lease's tree */
import assert from "node:assert/strict";
import { test } from "node:test";

import { holderOf, lease, MB, outsideOf, OWN, PASS, read, SHELL, shell } from "./shell-host.test.support.ts";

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

test("HEY-584: the processes under a parked lease's holder are not counted to the lease above it", async () => {
  const host = shell();
  host.process(20, { ppid: 11, cgroup: SHELL, anon: 7 * MB });
  host.process(21, { ppid: 20, cgroup: PASS, anon: MB });
  host.cgroup(PASS, { current: 300 * MB });
  const uses = await read(host, [lease(), lease({ id: "l2", pid: 20, parked: { jobs: 1, memoryBytes: 1 } })]);
  assert.deepEqual([holderOf(uses), outsideOf(uses), uses.l2], [42 * MB, 0, undefined]);
});
