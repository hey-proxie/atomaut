/** What `red-pr.ts` calls red when a pull request carries a hold. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { isBrokenRed } from "../../pulls/pr-state/red-pr.ts";

const check = (name: string, conclusion: string, completedAt: string) => ({ name, conclusion, completedAt });
const labelled = (labels: string[], checks: ReturnType<typeof check>[]) => ({ number: 2883, labels: labels.map((name) => ({ name })), statusCheckRollup: checks });
const HOLD = "hold:product-manager";
const holdsOwnRed = [check("deliberateRefusals", "FAILURE", "2026-10-01T18:27:00Z"), check("gate", "FAILURE", "2026-10-01T18:30:00Z"), check("ts / run", "SUCCESS", "2026-10-01T18:20:00Z")];

test("isBrokenRed: a hold's own two red jobs are HELD, not red; a real red beside a hold IS red; a red deliberateRefusals with no hold IS red", () => {
  const held = labelled([HOLD], holdsOwnRed);
  assert.equal(isBrokenRed(held), false, "#2883's shape: held, and red only in the hold's own jobs");
  const heldWithRealRed = labelled([HOLD], [...holdsOwnRed, check("ts / run", "FAILURE", "2026-10-01T19:00:00Z")]);
  assert.equal(isBrokenRed(heldWithRealRed), true, "the hold does not hide a real failure (the newest `ts / run` is the red one)");
  const raceNotHold = labelled(["session:worker-1"], [check("deliberateRefusals", "FAILURE", "2026-10-01T19:00:00Z"), check("gate", "FAILURE", "2026-10-01T19:01:00Z")]);
  assert.equal(isBrokenRed(raceNotHold), true, "a head-vs-tip race (#294) fails the same job with no hold, and that is broken");
  const heldGreen = labelled([HOLD], [check("ts / run", "SUCCESS", "2026-10-01T19:00:00Z")]);
  assert.equal(isBrokenRed(heldGreen), false, "a held PR that is green is neither");
});
