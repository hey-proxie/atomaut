/** HEY-533: how many copies may run by what they use, and a whole made-up trial on a clock the test moves */
import assert from "node:assert/strict";
import { test } from "node:test";

import { LEASE, madeUpTrial } from "./more-copies.test.support.ts";
import { coresFor, coverOf, lowLooksAfter, mayRunOf, mostCopies } from "./more-copies.ts";

const MB = 1024 ** 2;
const GB = 1024 * MB;

const seen = { running: 4, demand: 0.4, held: 8, mostBytes: 100 * MB, bookedBytesPerCore: 1.5 * GB };

test("HEY-533: the copies wait under half of the cores held, and one look at half starts the count again", () => {
  assert.equal(lowLooksAfter(0, 0.9, 2), 1);
  assert.equal(lowLooksAfter(1, 0.9, 2), 2);
  assert.equal(lowLooksAfter(5, 1, 2), 0);
});

test("HEY-533: while they wait the copies at most double", () => {
  assert.equal(mayRunOf(seen), 8);
});

test("HEY-533: no more run than would ask for half of the cores held, at their average, counted as at least 0.02", () => {
  assert.equal(mayRunOf({ ...seen, running: 16, demand: 3.2, held: 8 }), 20);
  assert.equal(mayRunOf({ ...seen, running: 20, demand: 0, held: 1, bookedBytesPerCore: 100 * GB }), 8);
  assert.equal(mayRunOf({ ...seen, running: 20, demand: 0, held: 8, bookedBytesPerCore: 100 * GB }), 40);
});

test("HEY-533: no more run than the booked memory holds at what a copy holds, at least 256 MB", () => {
  assert.equal(mostCopies({ held: 2, mostBytes: GB, bookedBytesPerCore: 1.5 * GB }), 3);
  assert.equal(mostCopies({ held: 2, mostBytes: 10 * MB, bookedBytesPerCore: GB }), 8);
  assert.equal(mostCopies({ held: 2, mostBytes: GB, bookedBytesPerCore: 0 }), 0);
});

test("HEY-533: no more run than 8 for each core held, and 64 in all", () => {
  assert.equal(mostCopies({ held: 3, mostBytes: MB, bookedBytesPerCore: 100 * GB }), 24);
  assert.equal(mostCopies({ held: 20, mostBytes: MB, bookedBytesPerCore: 100 * GB }), 64);
});

test("HEY-533: the cover is the demand rounded up and one, or the cores whose booked memory holds what the copies hold", () => {
  assert.equal(coverOf({ demand: 0.3, bytes: GB, bookedBytesPerCore: GB }), 2);
  assert.equal(coverOf({ demand: 2, bytes: GB, bookedBytesPerCore: GB }), 3);
  assert.equal(coverOf({ demand: 0.3, bytes: 4.5 * GB, bookedBytesPerCore: GB }), 5);
  assert.equal(coverOf({ demand: 0.3, bytes: 4 * GB, bookedBytesPerCore: 0 }), 2);
});

test("HEY-533: while faults wait that no copy can take, the cores that carry the running copies stay", () => {
  assert.equal(coresFor({ running: 64, mostBytes: MB, bookedBytesPerCore: 100 * GB }), 8);
  assert.equal(coresFor({ running: 6, mostBytes: GB, bookedBytesPerCore: 1.5 * GB }), 4);
  assert.equal(coresFor({ running: 6, mostBytes: MB, bookedBytesPerCore: GB }), 2);
  assert.equal(coresFor({ running: 9, mostBytes: GB, bookedBytesPerCore: 0 }), 2);
});

const sleeping = () => ({ cpu: 0, stall: 0 });
const computing = (quota: number) => ({ cpu: quota, stall: 0 });
const starved = () => ({ cpu: 0, stall: 1 });

test("HEY-533 Done-when: copies that sleep finish at least 3 times sooner on the same lease", async () => {
  const off = await madeUpTrial({ copy: sleeping, isLooked: false });
  const on = await madeUpTrial({ copy: sleeping, isLooked: true });
  assert.deepEqual([off.tried, on.tried, off.most], [40, 40, LEASE]);
  assert.ok(off.tookMs >= 3 * on.tookMs, `${off.tookMs} ms without the looks, ${on.tookMs} ms with them`);
  assert.ok(on.most > LEASE);
  assert.ok(on.said.some((words) => words.startsWith("break-check: the copies mostly wait (0.0 of 2 cores): up to")), on.said.join("\n"));
  assert.ok(on.waits[0]!.waitedMs > 0);
});

test("HEY-533 Done-when: copies that compute are never more than the cores held", async () => {
  const { most, tried, said } = await madeUpTrial({ copy: computing, isLooked: true });
  assert.deepEqual([most, tried], [LEASE, 40]);
  assert.deepEqual(said, []);
});

test("HEY-533: copies that a busy host starves, all stalled and no CPU time, count as computing", async () => {
  const { most, said } = await madeUpTrial({ copy: starved, isLooked: true });
  assert.equal(most, LEASE);
  assert.deepEqual(said, []);
});
