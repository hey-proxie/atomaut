/** HEY-66: what a pool keeps of a missing reviewer: its sentence, and when it is due a look and a line. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { MissingReviewer, REPEAT_MS } from "./missing.ts";

const HOUR = 3_600_000;

test("HEY-66: the line is due at first, not again inside the hour, and again at the hour", () => {
  const missing = new MissingReviewer(null);
  assert.equal(REPEAT_MS, HOUR);
  assert.deepEqual([0, 0, HOUR - 1, HOUR, HOUR + 1].map((now) => missing.takeSaying(now)), [true, false, false, true, false]);
});

test("HEY-66: a changed sentence is due at once", () => {
  const missing = new MissingReviewer("no primary");
  assert.equal(missing.sentence, "reviewer on, but none loaded: no primary. Fix that, then restart the board");
  assert.equal(missing.takeSaying(0), true);
  missing.found({ refusal: null });
  assert.equal(missing.sentence, "reviewer on, but none loaded: its gate loads now, so restart the board");
  assert.equal(missing.takeSaying(1), true);
});

test("HEY-66: a refused gate is due a look once an hour, and a reviewer the activation did not give never", () => {
  const refused = new MissingReviewer("no primary");
  assert.deepEqual([0, HOUR - 1, HOUR].map((now) => refused.takeLook(now)), [true, false, true]);
  assert.equal(refused.isNoneLoaded, false);
  const none = new MissingReviewer(null);
  assert.equal(none.takeLook(0), false);
  assert.equal(none.isNoneLoaded, true);
});

test("HEY-66: a refusal that ends in a full stop is not given a second one", () => {
  assert.equal(new MissingReviewer("no primary.").sentence, "reviewer on, but none loaded: no primary. Fix that, then restart the board");
});
