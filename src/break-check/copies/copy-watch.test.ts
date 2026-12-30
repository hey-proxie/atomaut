/** HEY-533: what a look at the copies leads to, over made-up readings */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import type { Cover } from "../host-share/held-cores.types.ts";
import type { Team } from "../trials.types.ts";
import { CopyUse } from "./copy-use.ts";
import type { Reading } from "./copy-use.types.ts";
import { CopyWatch } from "./copy-watch.ts";

const GB = 1024 ** 3;
const MB = 1024 ** 2;

test("HEY-533: one look under half starts nothing, two do", async () => {
  const { board, watch, look } = watched();
  watch.started("a", ["a.test.ts"]);
  watch.started("b", ["b.test.ts"]);
  await look();
  assert.deepEqual([board.added, watch.isWanted(), board.covers], [0, false, [null]]);
  await look();
  assert.deepEqual([board.added, watch.isWanted()], [2, true]);
});

test("HEY-533: a look with no copy running says nothing", async () => {
  const { board, look } = watched();
  await look();
  await look();
  assert.deepEqual(board.covers, []);
});

test("HEY-533: each change is said once: that the copies wait, and that they compute again, which ends the further ones", async () => {
  const { board, watch, look } = watched();
  watch.started("a", ["a.test.ts"]);
  watch.started("b", ["b.test.ts"]);
  for (let count = 0; count < 4; count++) await look();
  assert.deepEqual(board.said, ["break-check: the copies mostly wait (0.0 of 2 cores): up to 4 at once now"]);
  board.usage = 1;
  await look();
  await look();
  assert.deepEqual(board.said.slice(1), ["break-check: the copies compute again: no more than the cores held"]);
  assert.deepEqual([watch.isWanted(), board.covers.at(-1)], [false, null]);
});

test("HEY-533: a further copy goes on while no more run than may", async () => {
  const { board, watch, look } = watched();
  watch.started("a", ["a.test.ts"]);
  watch.started("b", ["b.test.ts"]);
  await look();
  await look();
  board.live = 4;
  assert.equal(watch.isWanted(), true);
  board.live = 5;
  assert.equal(watch.isWanted(), false);
});

test("HEY-533: no more copies are added than have a fault waiting", async () => {
  const { board, watch, look } = watched({ waiting: 1 });
  watch.started("a", ["a.test.ts"]);
  watch.started("b", ["b.test.ts"]);
  await look();
  await look();
  assert.equal(board.added, 1);
});

test("HEY-533: a late look takes the one before it with it, and leaves waiting copies waiting", async () => {
  const { board, watch, look } = watched();
  watch.started("a", ["a.test.ts"]);
  await look();
  board.now += 8000;
  await look();
  await look();
  assert.equal(watch.isWanted(), false);
  await look();
  assert.equal(watch.isWanted(), true);
  board.now += 8000;
  await look();
  assert.equal(watch.isWanted(), true);
});

test("HEY-533: the cover is all it can use when no fault waits or no more copies fit, and while faults wait the cores that carry the running copies stay", async () => {
  const { board, watch, look } = watched({ held: 4 });
  watch.started("a", ["a.test.ts"]);
  await look();
  await look();
  assert.deepEqual(board.covers.at(-1), { cores: 1, isAllItCanUse: false });
  board.waiting = 0;
  await look();
  assert.deepEqual(board.covers.at(-1), { cores: 1, isAllItCanUse: true });
  board.waiting = 10;
  board.live = 64;
  board.bytes = 2 * GB;
  await look();
  assert.deepEqual(board.covers.at(-1), { cores: 2, isAllItCanUse: true });
});

/** Run a copy beside `others` on a lease of 2 that stalls `stall` of its time, and say whether its host was too busy for its time limit. */
async function crowdingOf(others: number, stall: number): Promise<boolean> {
  const { board, watch, look } = watched();
  board.stall = stall;
  const scopes = Array.from({ length: others + 1 }, (_, index) => `copy-${index}`);
  for (const scope of scopes) watch.started(scope, ["a.test.ts"]);
  await look();
  return watch.ended("copy-0", { isMemoryStopped: false }).isCrowded;
}

test("HEY-533: a run is crowded when more copies than cores ran beside it and it stalled for at least half of its time", async () => {
  assert.equal(await crowdingOf(2, 0.5), true);
  assert.equal(await crowdingOf(2, 0.4), false);
  assert.equal(await crowdingOf(1, 0.9), false);
});

test("HEY-533: of the runs of the same test files the longest wait counts, and a run no look saw is none", async () => {
  const { watch, look } = watched();
  watch.started("first", ["a.test.ts"]);
  await look();
  await look();
  watch.ended("first", { isMemoryStopped: false });
  watch.started("second", ["a.test.ts"]);
  await look();
  watch.ended("second", { isMemoryStopped: false });
  watch.started("unseen", ["b.test.ts"]);
  watch.ended("unseen", { isMemoryStopped: false });
  assert.deepEqual(watch.waits(), [{ files: ["a.test.ts"], waitedMs: 10_000, overMs: 10_000 }]);
});

const unreadable = async (): Promise<Reading> => {
  throw new Error("no such file");
};

test("HEY-533: a look that fails is said and the looks go on", async () => {
  const said: string[] = [];
  const timer = { tick: stopNothing };
  const watch = new CopyWatch({
    use: new CopyUse({ read: unreadable, now: () => 0, everyMs: 5000 }), say: (words) => void said.push(words), bookedBytesPerCore: GB, everyMs: 5000,
    every: (_ms, look) => {
      timer.tick = look;
      return stopNothing;
    },
    held: { take: async () => assert.fail("no part is taken"), cores: () => 2, room: () => 2, settle: async () => {}, shrink: async () => {}, look: async () => {} },
  });
  watch.join({ waiting: () => 0, live: () => 1, add: stopNothing });
  watch.started("a", []);
  for (let count = 0; count < 2; count++) {
    timer.tick();
    await new Promise<void>((done) => setImmediate(done));
  }
  assert.deepEqual(said, Array.from({ length: 2 }, () => "break-check: the copies could not be looked at: no such file"));
});

/** A watch over copies on a lease of `held` cores, with `waiting` faults, whose readings, clock and team the test sets. */
function watched({ held = 2, waiting = 10 } = {}) {
  const board = { now: 0, held, room: held, waiting, live: 2, added: 0, covers: [] as Array<Cover | null>, said: [] as string[], usage: 0, stall: 0, bytes: 100 * MB };
  const read = async (): Promise<Reading> => ({ cpuMicros: board.usage * board.now * 1000, cpuStallMicros: board.stall * board.now * 1000, ioStallMicros: 0, heldBytes: board.bytes });
  const use = new CopyUse({ read, now: () => board.now, everyMs: 5000 });
  const watch = new CopyWatch({
    use, say: (words) => void board.said.push(words), bookedBytesPerCore: GB, everyMs: 5000, every: () => stopNothing,
    held: { take: async () => assert.fail("no part is taken"), cores: () => board.held, room: () => board.room, settle: async () => {}, shrink: async () => {}, look: async (cover) => void board.covers.push(cover) },
  });
  const team: Team = { waiting: () => board.waiting, live: () => board.live, add: () => void (board.added += 1, board.live += 1) };
  const leave = watch.join(team);
  const look = async (): Promise<void> => {
    board.now += 5000;
    await watch.look();
  };
  return { board, watch, look, leave };
}

function stopNothing(): void {}

test("HEY-533: after cores are given back the copies are judged against the lease's room, so they do not compute and wait by turns", async () => {
  const { board, watch, look } = watched({ held: 8, waiting: 0 });
  board.usage = 0.5;
  watch.started("a", []);
  watch.started("b", []);
  await look();
  await look();
  board.held = 2;
  await look();
  assert.deepEqual(board.covers.at(-1), { cores: 2, isAllItCanUse: true });
});

test("HEY-533: a tick with no copy running is not taken for a stop of break-check", async () => {
  const { board, watch, look } = watched();
  watch.started("a", []);
  await look();
  watch.ended("a", { isMemoryStopped: false });
  await look();
  board.now += 4000;
  watch.started("b", ["b.test.ts"]);
  board.now -= 4000;
  await look();
  assert.deepEqual(watch.waits().map(({ overMs }) => overMs), [5000]);
  watch.ended("b", { isMemoryStopped: false });
  assert.deepEqual(watch.waits().map(({ overMs }) => overMs), [5000, 1000]);
});

test("HEY-533: once no further copy can be made none is added, and the cores that cannot be used are given back", async () => {
  const { board, watch, look } = watched();
  watch.started("a", []);
  watch.started("b", []);
  watch.refuse();
  await look();
  await look();
  assert.equal(board.added, 0);
  assert.equal(present(board.covers.at(-1), "the last cover the board was given").isAllItCanUse, true);
});

test("HEY-533: a look that ends after the looks were left does nothing", async () => {
  const { board, watch, look, leave } = watched();
  watch.started("a", []);
  await look();
  leave();
  await look();
  assert.deepEqual([board.added, board.covers], [0, [null]]);
});

test("HEY-533: at the most copies that fit, with faults waiting, the cores that carry the running ones are not given back", async () => {
  const { board, watch, look } = watched({ held: 4 });
  const scopes = Array.from({ length: 17 }, (_, index) => `copy-${index}`);
  for (const scope of scopes) watch.started(scope, []);
  board.live = scopes.length;
  board.bytes = MB;
  await look();
  await look();
  assert.deepEqual(board.covers.at(-1), { cores: 5, isAllItCanUse: true });
});

test("HEY-533: while faults wait the cores that carry the running copies are kept, also while more copies can still be started", async () => {
  const { board, watch, look } = watched({ held: 4, waiting: 3 });
  const scopes = Array.from({ length: 10 }, (_, index) => `copy-${index}`);
  for (const scope of scopes) watch.started(scope, []);
  board.live = scopes.length;
  board.bytes = MB;
  await look();
  await look();
  assert.deepEqual(board.covers.at(-1), { cores: 3, isAllItCanUse: false });
});
