/** HEY-473: the other processes of a unit are killed at a time on a clock, not after a count of waits */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { endingOfOthers, KILLED } from "./end-others.ts";
import type { EndSeams } from "./end-others.types.ts";

/** A unit in memory, on a clock of its own: each look at it takes `lookMs`, and each process of `lives` ends at its time, when it has one. */
function unitOf(lives: Readonly<Record<number, number>>, lookMs = 0) {
  let now = 0;
  const signalled: [number, NodeJS.Signals, number][] = [];
  const killed = new Set<number>();
  const seams: EndSeams = {
    now: () => now,
    wait: async (ms) => { now += ms; },
    others: () => {
      now += lookMs;
      return Object.entries(lives).filter(([pid, end]) => now < end && !killed.has(Number(pid))).map(([pid]) => Number(pid));
    },
    signal: (pid, name) => {
      signalled.push([pid, name, now]);
      if (name === "SIGKILL") killed.add(pid);
    },
  };
  return { end: endingOfOthers(seams), signalled, at: () => now };
}

const NEVER = Number.MAX_SAFE_INTEGER;
const kills = (signalled: readonly [number, NodeJS.Signals, number][]) => signalled.filter(([, name]) => name === "SIGKILL");

test("HEY-473: SIGKILL is sent at 8 s by the clock though each look takes longer than the wait", async () => {
  const unit = unitOf({ 7: NEVER }, 300);
  assert.equal(await unit.end(), true);
  const [[pid, , at] = []] = kills(unit.signalled);
  assert.equal(pid, 7);
  assert.ok(present(at, "the time of the kill") >= 8000 && present(at, "the time of the kill") <= 8700, `killed at ${at} ms`);
});

test("HEY-473: when nothing is left, it ends at the next look and kills nothing", async () => {
  const unit = unitOf({ 7: 250 });
  assert.equal(await unit.end(), false);
  assert.deepEqual([unit.at(), unit.signalled], [300, [[7, "SIGTERM", 0]]]);
});

test("HEY-473: only what is left at the deadline is killed, and the answer says it killed", async () => {
  const unit = unitOf({ 7: 250, 8: NEVER });
  assert.equal(await unit.end(), true);
  assert.deepEqual(kills(unit.signalled), [[8, "SIGKILL", 8000]]);
});

test("HEY-473: a second caller joins the ending under way and learns that it killed, and a later one begins anew", async () => {
  const unit = unitOf({ 8: NEVER });
  assert.deepEqual(await Promise.all([unit.end(), unit.end()]), [true, true]);
  assert.equal(unit.signalled.length, 2);
  assert.equal(await unit.end(), false);
});

test("HEY-473: what is recorded of a kill says how long the process had", () => {
  assert.equal(KILLED, "killed: still running 8 s after it was told to end");
});
