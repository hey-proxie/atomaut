// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- pure
/** HEY-274: the board is the main cause of a stall from half of the disk's writes, or of the CPU used, over the last half minute */
import assert from "node:assert/strict";
import { test } from "node:test";
import { testEach } from "../../lib/test-each.ts";
import { CAUSE_BYTES_PER_SECOND, causedBy, SHARE_WINDOW_MS, ShareWindow } from "./share.ts";
import type { BoardShare } from "./share.types.ts";
import type { Usage } from "./usage.types.ts";

const MB = 1_000_000;

/** Counters at `at`: `board` and `host` are bytes written, and the reads and the CPU are none. */
const written = (at: number, board: number, host: number): Usage => ({ at, disk: { board: { read: 0, written: board }, host: { read: 0, written: host } }, threadsWritten: 0, cpu: null });

const disk = (over: Partial<NonNullable<BoardShare["disk"]>>): BoardShare => ({ disk: { ofWrites: 0.9, ofMoved: 0.9, writtenPerSecond: 40 * MB, ...over }, cpu: null });

testEach("what the board is the main cause of", [
  { name: "half of the writes", share: disk({ ofWrites: 0.5 }), causes: ["io"] },
  { name: "just under half of the writes", share: disk({ ofWrites: 0.499 }), causes: [] },
  { name: "most writes, beside a run that reads far more", share: disk({ ofMoved: 0.499 }), causes: [] },
  { name: "half of all that moved", share: disk({ ofMoved: 0.5 }), causes: ["io"] },
  { name: "most of next to nothing", share: disk({ writtenPerSecond: CAUSE_BYTES_PER_SECOND - 1 }), causes: [] },
  { name: "most of 1 MB/s", share: disk({ writtenPerSecond: CAUSE_BYTES_PER_SECOND }), causes: ["io"] },
  { name: "half of the CPU", share: { disk: null, cpu: 0.5 }, causes: ["cpu"] },
  { name: "just under half of the CPU", share: { disk: null, cpu: 0.499 }, causes: [] },
  { name: "nothing known", share: null, causes: [] },
], ({ share, causes }) => assert.deepEqual(causedBy(share), causes));

test("the share is of what was done since the oldest look of the last half minute", () => {
  const window = new ShareWindow();
  assert.equal(window.add(written(0, 500 * MB, 500 * MB)), null, "one look says nothing");
  assert.deepEqual(window.add(written(15_000, 530 * MB, 540 * MB))?.disk, { ofWrites: 0.75, ofMoved: 0.75, writtenPerSecond: 2 * MB });
  const later = window.add(written(15_000 + SHARE_WINDOW_MS, 530 * MB, 640 * MB))?.disk;
  assert.equal(later?.ofWrites, 0, "the look at 0 is too old, and what the board wrote before 15 s is no longer counted");
});

test("writes counted for the board before they reach the disk are no more than all of it", () => {
  const window = new ShareWindow();
  window.add(written(0, 0, 0));
  assert.equal(window.add(written(5_000, 40 * MB, 10 * MB))?.disk?.ofWrites, 1);
});

test("counters that cannot be read give no share of their own, and leave the other", () => {
  const window = new ShareWindow();
  window.add({ at: 0, disk: null, threadsWritten: null, cpu: { boardUsec: 0, hostUsec: 0 } });
  assert.deepEqual(window.add({ at: 5_000, disk: null, threadsWritten: null, cpu: { boardUsec: 30, hostUsec: 40 } }), { disk: null, cpu: 0.75 });
});

test("a look that comes late, as a held board's does, is compared with the one before it", () => {
  const window = new ShareWindow();
  window.add(written(0, 0, 0));
  assert.equal(window.add(written(SHARE_WINDOW_MS * 3, 300 * MB, 400 * MB))?.disk?.ofWrites, 0.75);
});
