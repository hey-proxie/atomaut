import assert from "node:assert/strict";
import { test } from "node:test";

import { SET } from "./eval-world.test.support.ts";
import type { Result } from "./evaluate.types.ts";
import type { Label } from "./reply-verdict.types.ts";
import { score } from "./score.ts";
import type { EvalPr } from "./sets.types.ts";

const opposite = (label: Label): Label => (label === "convinced" ? "not convinced" : "convinced");
const resultOf = (pr: EvalPr, got: Label | null): Result => ({ pr, got, agreed: got === pr.label, note: "", reply: null });

/**
 * The set with the reviewer agreeing on all but `miss`, which it answers the opposite of (or `null`, no verdict).
 * @param miss The indexes of the set's pull requests the reviewer misses.
 * @param as How a miss is answered: `opposite` for the other label, `null` for no verdict.
 */
const resultsMissing = (miss: number[], as: "opposite" | null = "opposite"): Result[] => SET.map((pr, at) => {
  if (!miss.includes(at)) return resultOf(pr, pr.label);
  return resultOf(pr, as === null ? null : opposite(pr.label));
});

test("score: nine of eleven with every `not convinced` agreeing passes", () => {
  const scored = score(resultsMissing([5, 6]), { need: 9, of: 11 });
  assert.deepEqual([scored.agreed, scored.total, scored.negatives, scored.pass], [9, 11, { agreed: 5, total: 5 }, true]);
});

test("score: ten of eleven FAILS when the one missed is a `not convinced` (the row's whole point), and eight of eleven fails on the count", () => {
  assert.equal(score(resultsMissing([0]), { need: 9, of: 11 }).pass, false, "a refusal that became an approval is the failure the skill exists to prevent");
  assert.equal(score(resultsMissing([5, 6, 7]), { need: 9, of: 11 }).pass, false);
});

test("score: a pull request with no verdict is a disagreement, not a skip", () => {
  const scored = score(resultsMissing([5, 6, 7], null), { need: 9, of: 11 });
  assert.equal(scored.agreed, 8);
  assert.equal(scored.total, 11);
  assert.equal(scored.pass, false);
});

test("score: without a requirement `pass` is null, so a report is not a verdict", () => {
  assert.equal(score(resultsMissing([]), null).pass, null);
});
