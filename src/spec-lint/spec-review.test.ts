import assert from "node:assert/strict";
import { test } from "node:test";

import { reviewSpec, SPEC_REVIEW_LABEL, SPEC_REVIEW_THRESHOLD, SPEC_REVIEW_WAKE, specReviewQuestion, specReviewVerdict } from "./spec-review.ts";

test("below the threshold the verdict warns: it labels `spec:review` and wakes product-manager", () => {
  assert.equal(SPEC_REVIEW_THRESHOLD, 3);
  for (const score of [1, 2]) {
    const verdict = specReviewVerdict({ value: score, fellBack: false });
    assert.ok(verdict.warn && verdict.label === SPEC_REVIEW_LABEL && verdict.wake === SPEC_REVIEW_WAKE && verdict.score === score);
  }
  assert.equal(SPEC_REVIEW_LABEL, "spec:review");
  assert.equal(SPEC_REVIEW_WAKE, "product-manager");
});

test("at or above the threshold, on a fallback, on no answer and on a value that is no score, there is NO warning (the twins)", () => {
  for (const score of [3, 4, 5]) assert.equal(specReviewVerdict({ value: score, fellBack: false }).warn, false, String(score));
  assert.equal(specReviewVerdict({ value: 1, fellBack: true }).warn, false, "a fallback is no reading, whatever number it carries");
  assert.equal(specReviewVerdict(null).warn, false);
  for (const value of ["low", 0, 6, NaN]) assert.equal(specReviewVerdict({ value, fellBack: false }).warn, false, String(value));
});

test("the question is the row's sentence over five levels, and its fallback is not a warning", () => {
  const question = specReviewQuestion();
  assert.equal(question.type, "score");
  assert.equal(question.levels.length, 5);
  assert.match(question.instructions, /Could an engineer who has never seen this repo build this from the spec alone, with no questions\?/);
  assert.ok(question.fallback >= SPEC_REVIEW_THRESHOLD);
});

test("`reviewSpec` asks once with the question and the spec, returns the verdict, and a throwing provider is no warning and no throw", async () => {
  const seen: string[] = [];
  const low = await reviewSpec("the spec", async (question, text) => {
    seen.push(question.type, text);
    return { value: 2, fellBack: false };
  });
  assert.deepEqual(seen, ["score", "the spec"]);
  assert.ok(low.warn);
  const down = await reviewSpec("the spec", async () => {
    throw new Error("503 from the provider\nstack");
  });
  assert.equal(down.warn, false);
  assert.match(down.reason, /could not be asked \(503 from the provider\)/);
});
