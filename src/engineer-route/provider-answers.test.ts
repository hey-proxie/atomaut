import assert from "node:assert/strict";
import { test } from "node:test";

import { decide } from "../decisions/decision-provider.ts";
import { present } from "../lib/present.ts";
import { choice, JEV, ON, QUESTIONS, rig, STATE, violation } from "./engineer-route-fixture.ts";

/** The 200 the API answered the first valid request with (2026-10-09T23:10Z): a zero-based, fractional score, and a choice under the floor. Recorded, not invented. */
const RECORDED_SCORE = { type: "score", score: 0.04, confidence: 0.97,
  legend: { 0: "one stated edit in one file", 1: "a few independent edits", 2: "a new small unit with a test", 3: "several subsystems", 4: "a design with open questions" },
  probabilities: { 0: 0.98, 1: 0.01, 2: 0.01, 3: 0, 4: 0 } };
const RECORDED_MECHANICAL = { type: "choice", choice: "yes", confidence: 0.44, probabilities: { yes: 0.72, no: 0.28 } };

/**
 * A reply under the floor has its value replaced, but its distribution (72% yes here) is still what the route reads.
 */
const RECORDED_200 = { model: "jev-1.13.0", usage: { input_tokens: 426, output_tokens: 46 },
  answers: { mechanical: RECORDED_MECHANICAL, subsystems: choice("no"), debugging: choice("no"), covered: choice("yes"), score: RECORDED_SCORE } };

test("CONTROL: the same request with the score's `criteria` left off is the API's HTTP 422, every question falls back with it, and the log says so", async () => {
  const rigged = rig({ triage: JEV, switches: ON, body: RECORDED_200, validates: true });
  const noLevels = { ...QUESTIONS, score: { ...QUESTIONS.score, levels: undefined as never } };
  const decision = await decide("model-routing", { state: STATE, questions: noLevels, deps: rigged.deps });
  assert.deepEqual([decision.via, decision.reason], ["none", "the API answered HTTP 422"]);
  assert.match(present(violation(rigged.sent[0]), "the schema violation in the first request sent"), /^score\.criteria/);
  assert.deepEqual(Object.values(decision.answers).map((a) => a.fellBack), [true, true, true, true], "one invalid question rejects the whole request");
  assert.equal(rigged.log()[0].answers.mechanical.reason, "the API answered HTTP 422");
});
