/** HEY-479: the kernel gives a parent its ended child's bytes when it reaps it, however late, and the parent is never charged what the child moved before the hold */
import assert from "node:assert/strict";
import { test } from "node:test";
import { GB } from "./samples.test.support.ts";
import { end, FIRST, IO_FULL, MB, MINUTE_LOOKS, move, pane, proc, reap, rig, SECOND, whileFrozen } from "./watch.test.support.ts";

const HEAVY = 500 * GB;
/** Run 2's reader moves this at each look: a figure of run 1 is read against it. */
const OTHER = 100 * MB;
type Host = ReturnType<typeof rig>;

/** Run 1 whose command (pid 13) has moved 500 GB under its tool's shell (12), beside run 2's reader (23), after the first look. */
async function begun(): Promise<Host> {
  const host = rig();
  host.put(...pane(FIRST, 10, { command: "heavy", diskBytes: HEAVY }), ...pane(SECOND, 20, { command: "other" }));
  await host.look(IO_FULL);
  return host;
}

/** `count` looks, run 2's reader moving at each, and run 1's `pid` moving `bytes`. */
const run = (host: Host, count: number, { pid = 12, bytes = 0 } = {}): Promise<void> => host.looks(count, () => {
  move(host, 23, OTHER);
  if (bytes > 0) move(host, pid, bytes);
}, IO_FULL);

/** What the board says after the hold has lasted `looks` looks more, past its 5 minutes. */
async function reasonAfter(host: Host, grow: { pid?: number; bytes?: number } = {}): Promise<string> {
  await run(host, 5 * MINUTE_LOOKS, grow);
  return host.signals()[0]!.reason;
}

/** The figure of the run named in `reason`, in GB. */
const gigabytesIn = (reason: string): number => Number(/([\d.]+) GB in/.exec(reason)![1]);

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
  assert.ok(gigabytesIn(host.signals()[0]!.reason) > 25);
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
