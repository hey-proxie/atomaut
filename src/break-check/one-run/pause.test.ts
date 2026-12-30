/** HEY-439: a run that hit its time while break-check was stopped is not a catch */
import assert from "node:assert/strict";
import { test } from "node:test";

import { PauseWatch, unfrozen } from "./pause.ts";

test("HEY-439: a gap in the beat is a pause, and a time limit hit during one is `paused`", () => {
  let clock = 0;
  const pause = new PauseWatch(() => clock);
  clock = 1000;
  assert.equal(pause.isPaused(), false);
  clock = 9000;
  assert.equal(pause.isPaused(), true);
  pause.end();
  assert.equal(unfrozen("time", pause), "paused");
  assert.equal(unfrozen("time", { isPaused: () => false }), "time");
  assert.equal(unfrozen("memory", pause), "memory");
});

test("HEY-439: a beat no later than its limit is no pause", () => {
  let clock = 0;
  const pause = new PauseWatch(() => clock);
  clock = 2500;
  assert.equal(pause.isPaused(), false);
  pause.end();
});
