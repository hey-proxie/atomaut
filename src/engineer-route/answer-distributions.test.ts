import assert from "node:assert/strict";
import { test } from "node:test";

import { decide } from "../decisions/decision-provider.ts";
import { JEV, ON, QUESTIONS, reply, rig, STATE } from "./engineer-route-fixture.ts";

/**
 * Asks the model routing for the answers to a reply whose mechanical and score answers are the given ones.
 * @param mechanical the mechanical answer the reply gives
 * @param score the score answer the reply gives
 */
const ask = async (mechanical: unknown, score: unknown) => {
  const rigged = rig({ triage: JEV, switches: ON, body: { answers: { ...reply({}).answers, mechanical, score } } });
  const decided = await decide("model-routing", { state: STATE, questions: QUESTIONS, deps: rigged.deps });
  return decided.answers;
};
const choiceWith = (probabilities: unknown) => ({ type: "choice", choice: "yes", confidence: 0.95, probabilities });
const scoreWith = (probabilities: unknown) => ({ type: "score", score: 1.04, confidence: 0.95, probabilities });

test("#4875 `decide` keeps a distribution only when it is one this question could have: unknown keys, a value over 1 or a total well over 1 drop it whole, and an empty record is not given", async () => {
  const good = await ask(choiceWith({ yes: 0.8, no: 0.2 }), scoreWith({ 0: 0.1, 1: 0.7, 2: 0.2, 3: 0, 4: 0 }));
  assert.deepEqual(good.mechanical.probabilities, { yes: 0.8, no: 0.2 }, "the control: a distribution that is one is kept");
  assert.deepEqual(good.score.probabilities, { 1: 0.1, 2: 0.7, 3: 0.2, 4: 0, 5: 0 }, "and a score's zero-based positions move onto the 1..5 levels `value` is on");
  assert.deepEqual([good.mechanical.value, good.score.value], ["yes", 2], "the value is read as it always was");
  for (const [what, probabilities] of [["an option the question does not have", { yes: 0.5, maybe: 0.5 }], ["a probability over 1", { yes: 1.2, no: 0 }], ["a negative one", { yes: 1.1, no: -0.1 }],
    ["a total well over 1", { yes: 0.9, no: 0.9 }], ["a non-number", { yes: "0.8", no: 0.2 }], ["an empty record", {}], ["an array", [0.8, 0.2]], ["nothing", undefined]] as const) {
    const { mechanical: answer } = await ask(choiceWith(probabilities), scoreWith({}));
    assert.deepEqual([what, answer.probabilities, answer.value], [what, undefined, "yes"], "the answer is still read; only its distribution is not given");
  }
  for (const [what, probabilities] of [["a sixth position", { 0: 0.5, 5: 0.5 }], ["a key that is not a position", { first: 1 }], ["a negative position", { "-1": 0.5, 0: 0.5 }], ["a fractional one", { 0.5: 1 }]] as const) {
    const answers = await ask(choiceWith({ yes: 0.8, no: 0.2 }), scoreWith(probabilities));
    assert.equal(answers.score.probabilities, undefined, what);
  }
  const rounded = await ask(choiceWith({ yes: 0.51, no: 0.51 }), scoreWith({}));
  assert.deepEqual(rounded.mechanical.probabilities, { yes: 0.51, no: 0.51 }, "a total a little over 1 is a rounded distribution and is kept");
});
