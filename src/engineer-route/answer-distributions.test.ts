import assert from "node:assert/strict";
import { test } from "node:test";
import { decide } from "../decisions/decision-provider.ts";
import { routeEngineer, routeState, QUESTIONS, type RouteRow } from "../routes/engineer-route-program.ts";
import { HAIKU_MODEL_ID } from "../worker-profile.ts";
import { JEV, ON, bodyOf, reply, rig, rowOf } from "./engineer-route-fixture.ts";
import type { FellBackAnswer } from "./answer-distributions.types.ts";

/** The three rows the chairman named, as replies: every question is under the floor of 0.9, so on the old rule none of them was a given answer at all. */
const ROUTED = {
  "0.8 mechanical, P(score <= 2) 0.7": { mechanical: "yes", p: { mechanical: 0.8, subsystems: 0.1, debugging: 0.05, score: { 1: 0.3, 2: 0.4, 3: 0.2, 4: 0.1 } } },
  "score split 0.45 at 2 and 0.4 at 3": { mechanical: "yes", p: { mechanical: 0.9, subsystems: 0.1, debugging: 0.05, score: { 2: 0.45, 3: 0.4, 4: 0.15 } } },
  "0.5 mechanical": { mechanical: "yes", p: { mechanical: 0.5, subsystems: 0.1, debugging: 0.05, score: { 1: 0.5, 2: 0.4, 3: 0.1 } } },
} as const;

test("#4875 DONE-WHEN 1: a row the provider rates 0.8 mechanical with P(score <= 2) of 0.7 routes to Haiku/high -- under a confidence floor of 0.9 it was discarded", async () => {
  const body = reply(ROUTED["0.8 mechanical, P(score <= 2) 0.7"]);
  assert.equal(body.answers.mechanical.confidence, 0.6000000000000001, "the control: a confidence of 0.6, which the old floor read as 'not given'");
  const routed = await routeEngineer(rowOf(), rig({ triage: JEV, switches: ON, body }).deps);
  assert.deepEqual([routed.route, routed.via, routed.profile?.model], ["haiku/high", "jev", HAIKU_MODEL_ID]);
  assert.match(routed.why, /P\(mechanical=yes\)=0\.800, .*P\(score<=3\)=0\.900/);
});

test("#4875 DONE-WHEN 1: a score split 0.45 at level 2 and 0.4 at level 3 routes to Sonnet/medium, mechanical or not (P(score <= 2) is 0.45 and P(score <= 3) 0.85, under Haiku's 0.9, #4902)", async () => {
  const split = ROUTED["score split 0.45 at 2 and 0.4 at 3"];
  const mechanical = await routeEngineer(rowOf(), rig({ triage: JEV, switches: ON, body: reply(split) }).deps);
  assert.deepEqual([mechanical.route, mechanical.profile?.model], ["sonnet/medium", "sonnet"]);
  const notMechanical = await routeEngineer(rowOf(), rig({ triage: JEV, switches: ON, body: reply({ ...split, p: { ...split.p, mechanical: 0.1 } }) }).deps);
  assert.equal(notMechanical.route, "sonnet/medium", "mechanical is not a gate (#4902): the same row at 0.1 routes the same");
  const scattered = { ...split, p: { ...split.p, score: { 2: 0.3, 3: 0.25, 4: 0.3, 5: 0.15 } } };
  const scatteredRouted = await routeEngineer(rowOf(), rig({ triage: JEV, switches: ON, body: reply(scattered) }).deps);
  assert.equal(scatteredRouted.route, "sonnet/high", "the control: P(score <= 3) of 0.55 is under 0.6");
});

test("#4902 DONE-WHEN 1: a row with P(mechanical) = 0.5 and P(score <= 3) 0.94 routes to Haiku/high: mechanical is not a gate, size and containment are", async () => {
  const body = reply({ p: { mechanical: 0.45, subsystems: 0.05, debugging: 0.19, score: { 1: 0.1, 2: 0.2, 3: 0.64, 4: 0.04, 5: 0.02 } } });
  const routed = await routeEngineer(rowOf(), rig({ triage: JEV, switches: ON, body }).deps);
  assert.deepEqual([routed.route, routed.via, routed.profile?.model], ["haiku/high", "jev", HAIKU_MODEL_ID]);
  assert.match(routed.why, /P\(mechanical=yes\)=0\.450, .*P\(score<=3\)=0\.940/);
  const crossing = reply({ p: { mechanical: 0.45, subsystems: 0.3, debugging: 0.19, score: { 1: 0.1, 2: 0.2, 3: 0.63, 4: 0.05, 5: 0.02 } } });
  const crossingRouted = await routeEngineer(rowOf(), rig({ triage: JEV, switches: ON, body: crossing }).deps);
  assert.equal(crossingRouted.route, "sonnet/medium", "P(score <= 3) 0.93 with P(subsystems) 0.3 is Sonnet/medium");
  const large = reply({ p: { mechanical: 0.45, subsystems: 0.05, debugging: 0.19, score: { 1: 0.05, 2: 0.1, 3: 0.1, 4: 0.5, 5: 0.25 } } });
  const largeRouted = await routeEngineer(rowOf(), rig({ triage: JEV, switches: ON, body: large }).deps);
  assert.equal(largeRouted.route, "sonnet/high", "P(score <= 3) 0.25 is Sonnet/high");
});

const assertRefusedAtAnyProbability = async (why: string, row: RouteRow, body: unknown) => {
  const rigged = rig({ triage: JEV, switches: ON, body });
  const routed = await routeEngineer(row, rigged.deps);
  assert.deepEqual([routed.route, routed.via, routed.profile, rigged.calls()], ["sonnet/high", "refused", null, 0], why);
};

test("#4875 DONE-WHEN 1: the absolute refusals hold at ANY probability -- lane:ceo, needs:chairman, a workflows Region and no Acceptance command are never asked, however sure", async () => {
  const sure = reply({ p: { mechanical: 1, subsystems: 0, debugging: 0, score: { 1: 1 } } });
  const refused: [string, RouteRow][] = [
    ["lane:ceo", rowOf({ labels: ["ready", "lane:ceo"] })],
    ["needs:chairman", rowOf({ labels: ["ready", "needs:chairman"] })],
    ["a workflows Region", rowOf({ body: bodyOf({ region: [".github/workflows/ci.yml"] }) })],
    ["no Acceptance command", rowOf({ body: bodyOf({ acceptance: "" }) })],
  ];
  for (const [why, row] of refused) {
    await assertRefusedAtAnyProbability(why, row, sure);
  }
  const control = await routeEngineer(rowOf(), rig({ triage: JEV, switches: ON, body: sure }).deps);
  assert.equal(control.route, "haiku/high", "the control: the same reply, on a row nothing refuses");
});

test("#4875 DONE-WHEN 1: the decision record keeps every question's FULL probabilities -- a choice's by option, the score's by 1-based level -- whether or not the floor replaced the value", async () => {
  const rigged = rig({ triage: JEV, switches: ON, body: reply(ROUTED["0.8 mechanical, P(score <= 2) 0.7"]) });
  await routeEngineer(rowOf(), rigged.deps);
  const { answers } = rigged.log().find((entry) => entry.answers !== undefined);
  assert.deepEqual(answers.mechanical.probabilities, { yes: 0.8, no: 0.19999999999999996 });
  assert.deepEqual(Object.keys(answers.score.probabilities), ["1", "2", "3", "4", "5"], "a score's keys are the levels its `value` is on, not the API's zero-based positions");
  assert.deepEqual(Object.values(answers.score.probabilities), [0.3, 0.4, 0.2, 0.1, 0]);
  assert.deepEqual((Object.values(answers) as FellBackAnswer[]).map((a) => a.fellBack), [true, true, true, true], "the control: the floor replaced every value, and the probabilities are there anyway");
});

/**
 * Asks the model routing for the answers to a reply whose mechanical and score answers are the given ones.
 * @param mechanical the mechanical answer the reply gives
 * @param score the score answer the reply gives
 */
const ask = async (mechanical: unknown, score: unknown) => {
  const rigged = rig({ triage: JEV, switches: ON, body: { answers: { ...reply({}).answers, mechanical, score } } });
  const decided = await decide("model-routing", { state: routeState(rowOf()), questions: QUESTIONS, deps: rigged.deps });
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
