/** HEY-479: the kernel gives a parent its ended child's bytes when it reaps it, however late, and the parent is never charged what the child moved before the hold */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import { endedChildrenOf, liveProcessReads } from "../host-readings/run-processes.ts";
import type { RunProcess } from "../host-readings/run-processes.types.ts";
import { GB } from "../samples.test.support.ts";
import { recordLook } from "./ended-children.ts";
import { Hold } from "./hold.ts";
import type { MadeUpHost, Moving } from "./late-reap.types.ts";
import { end, FIRST, IO_FULL, MB, MINUTE_LOOKS, move, pane, proc, reap, rig, SECOND, whileFrozen } from "./watch.test.support.ts";

const HEAVY = 500 * GB;
/** Run 2's reader moves this at each look: a figure of run 1 is read against it. */
const OTHER = 100 * MB;
/** A look with no start waiting, no frozen run and no ended child that stands. */
const NOTHING_MORE = { starts: 0, frozen: new Set<string>(), standing: new Set<string>(), endedBefore: [] };
/** A made-up host with run 1 whose command (pid 13) has moved 500 GB under its tool's shell (12), beside run 2's reader (23), after the first look. */
async function begun(): Promise<MadeUpHost> {
  const host = rig();
  host.put(...pane(FIRST, 10, { command: "heavy", diskBytes: HEAVY }), ...pane(SECOND, 20, { command: "other" }));
  await host.look(IO_FULL);
  return host;
}

/** `count` looks at `host`, run 2's reader moving at each, and run 1's `pid` moving `bytes`. */
const run = (host: MadeUpHost, count: number, { pid = 12, bytes = 0 }: Moving = {}): Promise<void> => host.looks(count, () => {
  move(host, 23, OTHER);
  if (bytes > 0) move(host, pid, bytes);
}, IO_FULL);

/** What the board says of `host` once its hold is past 5 minutes, `grow` naming what run 1 moves meanwhile. */
async function reasonAfter(host: MadeUpHost, grow: Moving = {}): Promise<string> {
  await run(host, 5 * MINUTE_LOOKS, grow);
  return host.signals()[0].reason;
}

/** The figure of the run named in `reason`, in GB. */
const gigabytesIn = (reason: string): number => Number(present(/([\d.]+) GB in/.exec(reason), "the GB figure named in the reason")[1]);

test("HEY-479: a parent that reaps one look late is not charged what its child moved before the hold", async () => {
  const host = await begun();
  end(host);
  await run(host, 1);
  reap(host);
  const reason = await reasonAfter(host);
  assert.match(reason, /^HEY-2's command `other`/);
});

test("HEY-479: nor is one that reaps many looks late", async () => {
  const host = await begun();
  end(host);
  await run(host, 20);
  reap(host);
  assert.match(await reasonAfter(host), /^HEY-2's command `other`/);
});

test("HEY-479: a parent that never reaps is charged for its own bytes and nothing else", async () => {
  const host = await begun();
  end(host);
  const reason = await reasonAfter(host, { bytes: GB });
  assert.match(reason, /^HEY-1/);
  assert.equal(gigabytesIn(reason), 60);
});

test("HEY-479: a parent that ignores SIGCHLD loses at most the looks that settle its child", async () => {
  const host = await begun();
  host.table.delete(13);
  const reason = await reasonAfter(host, { bytes: GB });
  assert.match(reason, /^HEY-1/);
  assert.equal(gigabytesIn(reason), 58);
});

test("HEY-479: a child reaped between the figures and the look for it is settled at the next look", async () => {
  const host = await begun();
  host.table.delete(13);
  await run(host, 1);
  move(host, 12, HEAVY);
  assert.match(await reasonAfter(host), /^HEY-2's command `other`/);
});

test("HEY-479: a parent whose child's bytes never come is counted again, though another child of it goes at each look", async () => {
  const host = await begun();
  let pid = 100;
  await host.looks(5 * MINUTE_LOOKS, () => {
    host.table.delete(pid);
    pid += 1;
    host.put(proc({ pid, ppid: 12, unit: FIRST, diskBytes: MB }));
    move(host, 12, GB);
    move(host, 23, OTHER);
  }, IO_FULL);
  assert.ok(gigabytesIn(host.signals()[0].reason) > 25);
});

test("HEY-479: a child that ended before the first look is not charged to the parent that reaps it in the hold", async () => {
  const host = rig();
  host.put(...pane(FIRST, 10, { command: "heavy", diskBytes: HEAVY }), ...pane(SECOND, 20, { command: "other" }));
  end(host);
  await run(host, 3);
  reap(host);
  assert.match(await reasonAfter(host), /^HEY-2's command `other`/);
});

test("HEY-479: a reused pid is not taken for the ended child", async () => {
  const host = await begun();
  end(host);
  await run(host, 1);
  move(host, 12, HEAVY);
  host.state.reused.add(13);
  assert.match(await reasonAfter(host), /^HEY-2's command `other`/);
});

test("HEY-479: a parent that reaps its child and ends between two looks passes it to no one as its own", async () => {
  const host = await begun();
  end(host);
  await run(host, 1);
  reap(host);
  reap(host, 12);
  assert.match(await reasonAfter(host), /^HEY-2's command `other`/);
});

test("HEY-479: a child of a run frozen before its parent reaped it is not charged after the thaw", async () => {
  const host = await begun();
  end(host);
  await whileFrozen(host, FIRST, () => run(host, 3));
  reap(host);
  assert.match(await reasonAfter(host), /^HEY-2's command `other`/);
});

test("HEY-479: a grandchild reaped by a parent that then ended waits until that parent is reaped too", async () => {
  const host = rig();
  host.put(...pane(FIRST, 10, { command: "make" }), proc({ pid: 30, ppid: 13, unit: FIRST, diskBytes: HEAVY }), ...pane(SECOND, 20, { command: "other" }));
  await host.look(IO_FULL);
  end(host, 30);
  await run(host, 1);
  reap(host, 30);
  end(host);
  await run(host, 3);
  reap(host);
  assert.match(await reasonAfter(host), /^HEY-2's command `other`/);
});

test("HEY-479: two children each reaped between the figures and the look for them, one look apart, are both settled", async () => {
  const host = rig();
  host.put(...pane(FIRST, 10, { command: "heavy", diskBytes: HEAVY }), proc({ pid: 30, ppid: 12, unit: FIRST, diskBytes: HEAVY }), ...pane(SECOND, 20, { command: "other" }));
  await host.look(IO_FULL);
  host.table.delete(13);
  await run(host, 1);
  move(host, 12, HEAVY);
  host.table.delete(30);
  await run(host, 1);
  move(host, 12, HEAVY);
  assert.match(await reasonAfter(host), /^HEY-2's command `other`/);
});

/** Take `looks` in `hold`, each the processes of one look, and answer the figure of the cause after them, or null. */
const figureAfter = (hold: Hold, ...looks: RunProcess[][]): number | null => {
  for (const processes of looks) hold.record(processes, NOTHING_MORE);
  hold.nameCause(present(looks.at(-1), "the last process list looked at"));
  return hold.cause?.figure ?? null;
};

const parentOf = (diskBytes: number): RunProcess => proc({ pid: 1, ppid: 0, unit: FIRST, diskBytes });
const childOf = (diskBytes: number, over: Partial<RunProcess> = {}): RunProcess => proc({ pid: 2, ppid: 1, unit: FIRST, diskBytes, ...over });

test("HEY-479: a hold counts each process's bytes exactly: none at the first look, none where nothing grew, and all of one born later", () => {
  const hold = new Hold(0, "io");
  assert.equal(figureAfter(hold, [parentOf(10)]), null);
  assert.equal(figureAfter(hold, [parentOf(10)]), null);
  assert.equal(figureAfter(hold, [parentOf(15)]), 5);
  assert.equal(figureAfter(hold, [parentOf(15), childOf(7)]), 12);
});

/** The pids a disk hold asks about once `child` of the first look has ended. */
const askedAfter = (child: RunProcess): number[] => {
  const hold = new Hold(0, "io");
  hold.record([parentOf(0), child], NOTHING_MORE);
  return hold.awaited([parentOf(0)]).map(({ pid }) => pid);
};

test("HEY-479: only an ended child that had moved something is asked about, down to one byte", () => {
  assert.deepEqual([childOf(0), childOf(0, { unread: true }), childOf(1)].map(askedAfter), [[], [], [2]]);
});

test("HEY-479: a CPU hold, which takes no child off its parent, lists and asks about none of them", () => {
  assert.equal(new Hold(0, "io").needsEndedBefore, true);
  const hold = new Hold(0, "cpu");
  assert.equal(hold.needsEndedBefore, false);
  hold.record([parentOf(0), childOf(0, { cpuTicks: 9 })], NOTHING_MORE);
  assert.deepEqual(hold.awaited([parentOf(0)]), []);
});

test("HEY-479: a new window keeps the reading of each process that can be read", () => {
  const hold = new Hold(0, "io");
  figureAfter(hold, [parentOf(10)]);
  hold.restartWindow(1);
  assert.equal(figureAfter(hold, [parentOf(15)]), 5);
});

test("HEY-479: a new window forgets the reading of a process that cannot be read", () => {
  const hold = new Hold(0, "io");
  figureAfter(hold, [parentOf(10)], [{ ...parentOf(10), unread: true }]);
  hold.restartWindow(1);
  assert.equal(figureAfter(hold, [parentOf(500)]), null);
});

test("HEY-479: the ended children of before are listed at the first look of a hold and at no later one", async () => {
  const listed: number[] = [];
  const reads = { processes: async () => [parentOf(0)], startOf: async () => null, endedChildren: async (pid: number) => { listed.push(pid); return []; } };
  const hold = new Hold(0, "io");
  for (let look = 0; look < 3; look += 1) await recordLook(hold, reads, { starts: 1, frozen: () => [] });
  assert.deepEqual(listed, [1]);
});

test("HEY-479: a child and its own child that end at one look are one child to their parent, however late it reaps", async () => {
  const host = rig();
  host.put(...pane(FIRST, 10, { command: "sh" }), proc({ pid: 30, ppid: 13, unit: FIRST, diskBytes: HEAVY }), ...pane(SECOND, 20, { command: "other" }));
  await host.look(IO_FULL);
  reap(host, 30);
  end(host);
  await run(host, 3);
  reap(host);
  assert.match(await reasonAfter(host), /^HEY-2's command `other`/);
});

test("HEY-479: the board's reads list the processes of a slice's scopes, and the ended children of one", async () => {
  const slice = temporaryDirectory("late-reap-");
  const scope = `${FIRST}-1.scope`;
  mkdirSync(join(slice, scope));
  writeFileSync(join(slice, scope, "cgroup.procs"), `${process.pid}\n`);
  const reads = liveProcessReads(async () => slice);
  const listed = await reads.processes([scope]);
  assert.deepEqual(listed.map(({ pid }) => pid), [process.pid]);
  assert.deepEqual(await reads.endedChildren(process.pid), []);
  const none = await Promise.all([async () => null, async () => { throw new Error("no slice"); }].map((directory) => liveProcessReads(directory).processes([scope])));
  assert.deepEqual(none, [[], []]);
});

const stat = (pid: number, state: string): string => `${pid} (sh) ${state} 1 ${"0 ".repeat(17)}${1000 + pid} 0`;

test("HEY-479: the ended children of a process are those of all its threads whose stat says ended", async () => {
  const files = new Map([
    ["/proc/7/task/7/children", "8 9 "], ["/proc/7/task/71/children", "10 11 "],
    ["/proc/8/stat", stat(8, "Z")], ["/proc/9/stat", stat(9, "S")], ["/proc/10/stat", stat(10, "X")],
  ]);
  const read = async (path: string): Promise<string> => {
    const text = files.get(path);
    if (text === undefined) throw new Error("ENOENT");
    return text;
  };
  const seams = { procRoot: "/proc", read, children: async () => ["7", "71"] };
  assert.deepEqual(await endedChildrenOf(seams, 7), [{ pid: 8, started: 1008 }, { pid: 10, started: 1010 }]);
  assert.deepEqual(await endedChildrenOf({ ...seams, children: async () => { throw new Error("ENOENT"); } }, 7), []);
});

test("HEY-479: a child that ends between the two reads of the first look is not charged to the parent that reaps it later", async () => {
  const child = childOf(HEAVY);
  const reads = [[parentOf(0), child], [parentOf(0)], [parentOf(0)], [parentOf(HEAVY)], [parentOf(HEAVY)]];
  let at = 0;
  let isStanding = true;
  const seams = { processes: async () => reads[at++], startOf: async () => (isStanding ? child.started : null), endedChildren: async () => [] };
  const hold = new Hold(0, "io");
  const look = (): Promise<readonly RunProcess[]> => recordLook(hold, seams, { starts: 1, frozen: () => [] });
  await look();
  await look();
  isStanding = false;
  await look();
  await look();
  hold.nameCause([parentOf(HEAVY)]);
  assert.equal(hold.cause, null);
});
