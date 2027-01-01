/** The watcher over a made clock and made profiles. */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { ProfileTaker } from "../board-use/board-use.types.ts";
import type { Sampler, StopTicks, Tick } from "./loop-holds.types.ts";
import { profileOf } from "./profile-fixture.test.support.ts";
import { createHoldRecord } from "./record.ts";
import { HELD_OVER_MS, LINE_EVERY_MS, RESTART_MS, startHoldWatcher, TICK_MS } from "./watcher.ts";
import type { MadeThread } from "./watcher.types.ts";

/**
 * A watcher whose clock, processor time and profiles are the test's: `made` is what the test sets and reads. `tick(lateMs)` passes one tick's time and `lateMs` more, then looks. `wallAheadMs` moves the clock the
 * lines are limited by, without holding the thread. `tally` takes each profile in place of the watcher's own.
 */
function madeWatcher(tally?: ProfileTaker) {
  const made: MadeThread = { at: 0, wallAheadMs: 0, cpuUs: 0, starts: 0, stops: 0, takesMs: 0, isProfilerBroken: false, isStopped: false, profile: profileOf([]), look: async () => undefined };
  const said: string[] = [];
  const record = createHoldRecord(() => made.at);
  const watcher = startHoldWatcher({ name: "test", record, root: "/checkout", now: () => made.at, wall: () => made.at + made.wallAheadMs, cpu: () => ({ user: made.cpuUs, system: 0 }),
    repeat: repeatOn(made), err: (line) => { said.push(line); }, sampler: samplerOf(made), ...(tally !== undefined && { tally }) });
  const tick = async (lateMs = 0): Promise<void> => {
    made.at += TICK_MS + lateMs;
    await made.look();
  };
  return { made, said, record, watcher, tick };
}

function repeatOn(made: MadeThread) {
  return (run: Tick, ms: number): StopTicks => {
    assert.equal(ms, TICK_MS);
    Object.assign(made, { look: run });
    return () => { Object.assign(made, { isStopped: true }); };
  };
}

function samplerOf(made: MadeThread): Sampler {
  return {
    start: async () => { Object.assign(made, { starts: made.starts + 1 }); },
    stop: async () => {
      Object.assign(made, { stops: made.stops + 1 });
      if (made.isProfilerBroken) throw new Error("no profiler");
      Object.assign(made, { at: made.at + made.takesMs });
      return made.profile;
    },
  };
}

test("a thread busy for a second or less since the last look is no hold, and one busy longer is, however little the timer was late", async () => {
  const { said, record, tick, made } = madeWatcher();
  made.profile = profileOf([["(idle)", 100], ["spin", 1000]]);
  await tick(HELD_OVER_MS);
  assert.deepEqual([said.length, record.figures()?.lastHour], [0, 0]);
  made.profile = profileOf([["(idle)", 40], ["spin", 1060]]);
  await tick(HELD_OVER_MS);
  assert.deepEqual([said.length, record.figures()?.longestMs], [1, 1060]);
});

test("a look within a second of the last reads no profile", async () => {
  const { made, tick } = madeWatcher();
  await tick(HELD_OVER_MS - TICK_MS);
  assert.equal(made.stops, 0);
});

test("the line says the length, the processor time and what ran in the held stretch", async () => {
  const { said, tick, made } = madeWatcher();
  await tick();
  made.profile = profileOf([["spin", 9000], ["lstatSync > found", 4256], ["spin", 1]]);
  made.cpuUs += 4_000_000;
  await tick(4156);
  assert.deepEqual(said, ["test: the board thread was held 4256 ms (cpu 4000 ms), in lstatSync at src/found.ts:105 < src/gather.ts:142 level=info\n"]);
});

test("the held stretch is placed by when the profile was asked for, not by when it came", async () => {
  const { said, tick, made } = madeWatcher();
  made.takesMs = 5000;
  made.profile = profileOf([["spin", 3000], ["lstatSync > found", 2000]]);
  await tick(2000);
  assert.match(said[0] ?? "", /in lstatSync at /);
});

test("at most one line a minute, and the next says how many more there were and the longest", async () => {
  const { made, said, record, tick } = madeWatcher();
  await tick(1400);
  await tick(2000);
  await tick(1100);
  assert.equal(said.length, 1);
  made.wallAheadMs += LINE_EVERY_MS - TICK_MS;
  await tick();
  await tick(1200);
  assert.match(said[1] ?? "", /held 1300 ms .*, and 2 more since the last line, the longest 2100 ms level=info\n$/);
  assert.equal(record.figures()?.longestMs, 2100);
  made.wallAheadMs += LINE_EVERY_MS;
  await tick();
  await tick(1000);
  assert.doesNotMatch(said[2] ?? "", /more since/);
});

test("the profile starts again every ten minutes, and what the restart takes is no hold", async () => {
  const { made, said, tick, record } = madeWatcher();
  made.takesMs = 3000;
  while (made.at < RESTART_MS - TICK_MS) await tick();
  assert.equal(made.stops, 0, "not yet ten minutes on");
  await tick();
  assert.equal(made.at - made.takesMs, RESTART_MS, "at ten minutes and no later");
  assert.deepEqual([made.stops, made.starts], [1, 2]);
  await tick();
  assert.deepEqual([made.stops, said.length, record.figures()?.lastHour], [1, 0, 0]);
});

test("a profiler that fails still has its holds counted and said", async () => {
  const { said, record, tick, made } = madeWatcher();
  made.isProfilerBroken = true;
  await tick(1500);
  assert.match(said[0] ?? "", /in a task the profiler gave no profile of level=info/);
  assert.deepEqual([record.figures()?.lastHour, record.figures()?.longestMs], [1, 1500]);
  assert.equal(made.starts, 2);
});

test("stop ends the ticks", () => {
  const { watcher, made } = madeWatcher();
  watcher.stop();
  assert.equal(made.isStopped, true);
});

test("a throw while a hold is said does not leave a tick rejected, and the next hold is still seen", async () => {
  const { said, record, tick, made } = madeWatcher();
  Object.assign(made, { profile: { nodes: null } });
  await tick(1500);
  made.profile = profileOf([["spin", 1600]]);
  await tick(1500);
  assert.equal(said.length, 1);
  assert.equal(record.figures()?.lastHour, 1);
});

test("a look that comes while the last one is still reading the profile reads none", async () => {
  const { made, tick } = madeWatcher();
  await Promise.all([tick(1500), tick(1500)]);
  assert.equal(made.stops, 1);
});

test("what reading a held look's profile takes is not a hold of its own", async () => {
  const { made, tick } = madeWatcher();
  made.takesMs = 5000;
  await tick(1500);
  await tick();
  assert.equal(made.stops, 1);
});

test("a hold exactly a minute after a line has a line of its own", async () => {
  const { made, said, tick } = madeWatcher();
  await tick(1500);
  made.wallAheadMs = 60_000 - (TICK_MS + 1500);
  await tick(1500);
  assert.equal(said.length, 2);
});

test("HEY-677: each profile the watcher ends is handed to the tally, one a hold ended early too", async () => {
  const tallied: unknown[] = [];
  const { made, tick } = madeWatcher((profile) => { tallied.push(profile); });
  made.profile = profileOf([["spin", 1500]]);
  await tick(1500);
  assert.deepEqual(tallied, [made.profile]);
  while (made.stops < 2) await tick();
  assert.equal(tallied.length, 2);
});

test("HEY-677: a tally that throws does not lose the hold", async () => {
  const { made, record, tick } = madeWatcher(() => { throw new Error("unreadable"); });
  made.profile = profileOf([["spin", 1600]]);
  await tick(1500);
  assert.equal(record.figures()?.lastHour, 1);
});
