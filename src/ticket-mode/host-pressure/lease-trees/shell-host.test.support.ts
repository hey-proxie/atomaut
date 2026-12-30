// @ts-check
/** A person's shell with a command in a pass's cgroup, and what is read of it. */
import assert from "node:assert/strict";

import { madeHost } from "../lease-trees.test.support.ts";
import type { MadeHost } from "../lease-trees.test.types.ts";
import { leaseTrees } from "../lease-trees.ts";
import type { LeaseUses, TreeLease } from "../lease-trees.types.ts";

export const MB = 1024 ** 2;
export const SHELL = "/user.slice/shell.scope";
export const OWN = "/runs.slice/agent-org-run-HEY_1-cmd-1.scope";
export const RUN = "/runs.slice/agent-org-run-HEY_1-7.scope";
export const PASS = "/app.slice/run-u1.scope";
export const lease = (over: Partial<TreeLease> = {}): TreeLease => ({ id: "l1", pid: 10, unit: null, ...over });
export const read = async (host: MadeHost, leases: readonly TreeLease[] = [lease()]) => leaseTrees(host.procs)(leases);

const figureOf = (uses: LeaseUses, id: string, where: "holder" | "outside"): number => {
  const use = uses[id];
  assert.ok(use === undefined || !("unread" in use));
  return use?.[where].bytes ?? 0;
};

export const holderOf = (uses: LeaseUses, id: string = "l1"): number => figureOf(uses, id, "holder");
export const outsideOf = (uses: LeaseUses, id: string = "l1"): number => figureOf(uses, id, "outside");

/** A shell whose command runs in the pass's cgroup, holding `anon` of private memory, in a cgroup that holds `current`, or has no memory controller. */
export function withPass(current: number | undefined, anon: number = MB): MadeHost {
  const host = shell();
  host.process(12, { ppid: 11, cgroup: PASS, anon });
  host.cgroup(PASS, current === undefined ? {} : { current });
  return host;
}

/** A person's shell: its bash (pid 2), the holder `10` in it, and a waiting script `11`. */
export function shell(): MadeHost {
  const host = madeHost();
  host.process(2, { ppid: 1, cgroup: SHELL, anon: 500 * MB });
  host.process(10, { ppid: 2, cgroup: SHELL, anon: 40 * MB });
  host.process(11, { ppid: 10, cgroup: SHELL, anon: 2 * MB, swap: MB });
  return host;
}
