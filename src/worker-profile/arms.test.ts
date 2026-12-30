import assert from "node:assert/strict";
import { test } from "node:test";

import { ARM, armOf, ROUND_TRIPS_PARAGRAPH, TRIPS_ARM, tripsArmOf } from "./arms.ts";

/** Row 4046 is calm and 4047 is control. */
const CALM_ROW = 4046;
const CONTROL_ROW = 4047;
/** One row of each cell: row mod 4 is 0 calm+batched, 1 control+batched, 2 calm+control, 3 control+control. */
const CELLS = { calmBatched: 4048, controlBatched: 4049, calmControl: 4046, controlControl: 4047 };

test("#4070 row 4048 is calm and row 4047 is control; the same on a second call; a spread of rows uses both arms", () => {
  assert.equal(armOf(CALM_ROW), ARM.CALM);
  assert.equal(armOf(CONTROL_ROW), ARM.CONTROL);
  assert.equal(armOf(CALM_ROW), armOf(CALM_ROW), "no randomness: the same row is the same arm");
  const arms = Array.from({ length: 100 }, (_, i) => armOf(4000 + i));
  assert.equal(arms.filter((a) => a === ARM.CALM).length, 50, "THE POSITIVE CONTROL: both arms occur, half each, so 'control' is not simply what the rule returns");
});

test("#4182 over rows 4000 to 4099 each of the four cells holds exactly 25 rows, and the cells are the ones CELLS names", () => {
  const counts = new Map<string, number>();
  for (let row = 4000; row < 4100; row += 1) {
    const cell = `${armOf(row)}+${tripsArmOf(row)}`;
    counts.set(cell, (counts.get(cell) ?? 0) + 1);
  }
  assert.equal(counts.size, 4, "THE POSITIVE CONTROL: all four cells occur, so a map that kept two would not pass");
  for (const [cell, n] of counts) assert.equal(n, 25, `${cell} holds 25 rows`);
  assert.deepEqual([CELLS.calmBatched, CELLS.controlBatched, CELLS.calmControl, CELLS.controlControl].map((r) => `${armOf(r)}+${tripsArmOf(r)}`),
    ["calm+batched", "control+batched", "calm+control", "control+control"]);
});

test("#4182 the same row is the same arm on every call, and tripsArmOf is not armOf under another name", () => {
  for (const row of [4046, 4047, 4048, 4049]) assert.equal(tripsArmOf(row), tripsArmOf(row), "no randomness");
  const agreeing = Array.from({ length: 100 }, (_, i) => 4000 + i).filter((row) => (armOf(row) === ARM.CALM) === (tripsArmOf(row) === TRIPS_ARM.BATCHED));
  assert.equal(agreeing.length, 50, "NEGATIVE CONTROL: the two assignments agree on half the rows, not on all (a copy of armOf) or none (its inverse)");
});

test("#4182 the paragraph has no word of four or more capitals, and states its reason", () => {
  assert.doesNotMatch(ROUND_TRIPS_PARAGRAPH, /\b[A-Z]{4,}\b/);
  assert.match(ROUND_TRIPS_PARAGRAPH, /so fewer round trips cost less/, "the reason sentence is there");
  assert.match(ROUND_TRIPS_PARAGRAPH, /same turn/);
  assert.match(ROUND_TRIPS_PARAGRAPH, /one script that prints a summary/);
});
