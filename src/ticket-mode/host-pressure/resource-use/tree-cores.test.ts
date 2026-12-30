/** HEY-603: the cores a lease's process tree used outside its own scope, from the CPU time of its cgroups at each look */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { TreeCores } from "../sample.types.ts";
import { hostSample } from "../samples.test.support.ts";
import type { LeaseUses } from "./lease-trees.types.ts";
import { treeWatch } from "./tree-cores.ts";
import type { LeasesAt, ReadUse, WatchedLease } from "./tree-cores.types.ts";

const SECOND = 1_000_000;
const STEP_MS = 10_000;

const none = { bytes: 0, swapBytes: 0 };

/** A lease's tree whose cgroups have used the `seconds` of CPU time by name. */
const tree = (seconds: Record<string, number>): ReadUse =>
  ({ holder: none, outside: none, isElsewhere: true, cpu: Object.entries(seconds).map(([cgroup, used]) => ({ cgroup, usec: used * SECOND })) });

/** A tree of the `seconds` with the CPU time of another cgroup left out. */
const partialTree = (seconds: Record<string, number>): ReadUse => ({ ...tree(seconds), isCpuPartial: true });

/** What a watch says of the lease `a` at looks 10 s apart of a host of 16 cores, at each of which its tree is as `looks` say; `leases` is what the ledger holds at each. */
function watched(looks: readonly (LeaseUses[string] | undefined)[], leases: LeasesAt = () => [{ id: "a" }]): (TreeCores | undefined)[] {
  const watch = treeWatch();
  return looks.map((use, look) => watch(hostSample({ at: look * STEP_MS, cores: 16, ...(use !== undefined && { leaseUses: { a: use } }) }), leases(look)).treeCores?.a);
}

test("HEY-603: two cgroups are added up, over the last 30 s, once they have been looked at twice", () => {
  const looks = [0, 1, 2, 3, 4].map((look) => tree({ x: 20 * look, y: 10 * look }));
  assert.deepEqual(watched([...looks, tree({ x: 80, y: 40 }), tree({ x: 80, y: 40 }), tree({ x: 80, y: 40 })]), ["unseen", 3, 3, 3, 3, 2, 1, 0]);
});

test("HEY-603: a cgroup that has ended keeps what it added for the 30 s, and then nothing is said", () => {
  assert.deepEqual(watched([tree({ x: 0 }), tree({ x: 30 }), undefined, undefined, undefined, undefined]), ["unseen", 3, 1.5, 1, undefined, undefined]);
});

test("HEY-603: a cgroup born between two looks counts from nothing, up to what the host's cores could use in that time", () => {
  assert.deepEqual(watched([undefined, tree({ x: 160 })]), [undefined, 16]);
});

test("HEY-603: an old cgroup first seen cannot be told at that look, and counts from there", () => {
  assert.deepEqual(watched([undefined, tree({ x: 161 }), tree({ x: 181 })]), [undefined, "unseen", 2]);
});

test("HEY-603: a counter that goes down cannot be told at that look, and counts from there", () => {
  assert.deepEqual(watched([tree({ x: 50 }), tree({ x: 60 }), tree({ x: 5 }), tree({ x: 25 })]), ["unseen", 1, "unseen", 2]);
});

test("HEY-603: the history of a lease that was parked, detached, gone or unread is dropped", () => {
  const looks = [tree({ x: 0 }), tree({ x: 10 }), tree({ x: 20 }), tree({ x: 30 })];
  const aways: readonly (readonly WatchedLease[])[] = [[{ id: "a", parked: { jobs: 1, memoryBytes: 1 } }], [{ id: "a", detached: true }], []];
  for (const away of aways) {
    assert.deepEqual(watched(looks, (look) => (look === 2 ? away : [{ id: "a" }])), ["unseen", 1, undefined, "unseen"], JSON.stringify(away));
  }
  assert.deepEqual(watched([tree({ x: 0 }), tree({ x: 10 }), { unread: true }, tree({ x: 30 })]), ["unseen", 1, "unseen", "unseen"]);
});

test("HEY-603: a tree with CPU time left out cannot be told, and what it could read is still followed", () => {
  assert.deepEqual(watched([tree({ x: 0 }), partialTree({ x: 10 }), tree({ x: 20 })]), ["unseen", "unseen", 1]);
});

test("HEY-603: looks too far apart to be compared are one look only", () => {
  const watch = treeWatch();
  const at = (time: number, used: number) => watch(hostSample({ at: time, cores: 16, leaseUses: { a: tree({ x: used }) } }), [{ id: "a" }]).treeCores?.a;
  assert.deepEqual([at(0, 0), at(40_000, 40)], ["unseen", "unseen"]);
});

test("HEY-603: a cgroup first seen after a look that left CPU time out is not counted from nothing", () => {
  assert.deepEqual(watched([tree({ x: 0 }), partialTree({ x: 0 }), tree({ x: 0, y: 70 }), tree({ x: 0, y: 90 })]), ["unseen", "unseen", "unseen", 2]);
});

test("HEY-603: a tree whose only cgroup elsewhere has no CPU figure cannot be told, not nothing running elsewhere", () => {
  assert.deepEqual(watched([partialTree({}), partialTree({})]), ["unseen", "unseen"]);
});
