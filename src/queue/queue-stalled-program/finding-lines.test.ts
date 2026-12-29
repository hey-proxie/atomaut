/** The report's summary lines. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { neverScheduledLine, supersededLine } from "./finding-lines.ts";

test("neverScheduledLine: zero flagged still states the claim, not silence", () => {
  const line = neverScheduledLine([]);
  assert.match(line, /^QUEUE:/);
  assert.match(line, /nothing open with zero scheduled runs/);
});

test("neverScheduledLine: names every flagged PR", () => {
  const line = neverScheduledLine([1808, 1810]);
  assert.match(line, /#1808|1808/);
  assert.match(line, /1810/);
});

test("#1623: the summary line is stated when nothing is found, and names every blocked PR when something is", () => {
  assert.match(supersededLine([]), /^QUEUE: nothing blocked by a superseding gate/);
  assert.equal(supersededLine([1617, 1618]), "QUEUE: 2 blocked by a superseding gate: 1617 1618");
});
