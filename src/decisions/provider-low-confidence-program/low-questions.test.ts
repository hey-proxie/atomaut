import assert from "node:assert/strict";
import { test } from "node:test";

import type { DecisionCounts } from "../provider-low-confidence.types.ts";
import { CLASS_ID } from "./improvement-row.ts";
import { DAY, decisions, keysOf, NOW, readingOf } from "./low-confidence.test.support.ts";
import { lowConfidenceQuestions, MIN_DECISIONS, MIN_UNDER_FLOOR_SHARE, questionVerdict } from "./low-questions.ts";


/**
 * The keys of the questions that are low in the decisions a test makes of the `score` question of the routing use.
 * @param counts how many decisions, and how many of each kind
 */
const lowKeysOf = (counts: DecisionCounts): string[] => keysOf(readingOf(decisions("model-routing", "score", counts)));

test("the constants are the row's: 20 decisions and MORE than 30%", () => {
  assert.equal(MIN_DECISIONS, 20);
  assert.equal(MIN_UNDER_FLOOR_SHARE, 0.3);
  assert.equal(CLASS_ID, "provider-low-confidence");
});

test("19 decisions at 100% under the floor is not a question worth a row, and its 20-decision twin is", () => {
  assert.deepEqual(lowKeysOf({ total: 19, held: 19 }), []);
  assert.deepEqual(lowKeysOf({ total: 20, held: 20 }), ["model-routing/score"]);
});

test("20 decisions at EXACTLY 30% is not, and 20 at 35% is: the share is exclusive", () => {
  assert.deepEqual(lowKeysOf({ total: 20, held: 6 }), []);
  assert.deepEqual(lowKeysOf({ total: 20, held: 7 }), ["model-routing/score"]);
});

test("the edges move with the options a caller names, so they are the two numbers and not two copies of them", () => {
  const reading = readingOf(decisions("model-routing", "score", { total: 10, held: 6 }));
  assert.deepEqual(lowConfidenceQuestions(reading), []);
  assert.equal(lowConfidenceQuestions(reading, { minDecisions: 10 }).length, 1);
  assert.deepEqual(lowConfidenceQuestions(reading, { minDecisions: 10, share: 0.6 }), []);
});

test("a refusal, a 422 or a timeout is not low confidence: 20 decisions with 10 refused and none under the floor files nothing, and the same 10 under the floor does", () => {
  assert.deepEqual(lowKeysOf({ total: 20, held: 0, refusals: 10 }), []);
  assert.deepEqual(lowKeysOf({ total: 20, held: 10 }), ["model-routing/score"]);
});

test("decisions older than the window are not counted: the same 20 are low inside it and nothing outside it", () => {
  const old = decisions("model-routing", "score", { total: 20, held: 20 }).map((decision) => ({ ...decision, at: NOW - 2 * DAY }));
  assert.deepEqual(keysOf(readingOf(old)), []);
  assert.deepEqual(keysOf(readingOf(old, 3 * DAY)), ["model-routing/score"]);
});

test("two questions of one use are two rows' worth, each judged on its own decisions", () => {
  const lines = [...decisions("model-routing", "score", { total: 20, held: 10 }), ...decisions("model-routing", "mechanical", { total: 20, held: 1 })];
  assert.deepEqual(keysOf(readingOf(lines)), ["model-routing/score"]);
});

test("a question is settled only with at least 20 decisions at or under 30%: too few is not settled, and not asked is not settled", () => {
  const verdict = (total: number, held: number) => questionVerdict(readingOf(decisions("model-routing", "score", { total, held })), "model-routing/score").verdict;
  assert.equal(verdict(20, 6), "settled");
  assert.equal(verdict(20, 7), "still-low");
  assert.equal(verdict(19, 0), "too-few");
  assert.equal(questionVerdict(readingOf([]), "model-routing/score").verdict, "not-asked");
});
