import assert from "node:assert/strict";
import { test } from "node:test";
import { decide } from "../decisions/decision-provider.ts";
import { routeEngineer, routeState, QUESTIONS, type Answers, type Route } from "../routes/engineer-route-program.ts";
import { HAIKU_AUTOCOMPACT_WINDOW_TOKENS, HAIKU_MODEL_ID } from "../worker-profile.ts";
import { JEV, ON, bodyOf, choice, reply, rig, rowOf, violation, withoutProbabilities } from "./engineer-route-fixture.ts";
import type { FellBackAnswer } from "./answer-distributions.types.ts";
import type { RequestQuestions, TypedQuestions } from "./provider-answers.types.ts";

test("provider ON: clean answers are Haiku/high with the Haiku profile; a non-mechanical score 3 with subsystems no is Haiku/high (#4902); one unsure of subsystems is Sonnet/medium; a subsystem yes is Sonnet/high", async () => {
  const haiku = rig({ triage: JEV, switches: ON });
  const haikuRouted = await routeEngineer(rowOf(), haiku.deps);
  assert.deepEqual([haikuRouted.route, haikuRouted.via, haikuRouted.profile?.model, haikuRouted.profile?.effort, haikuRouted.profile?.autocompactWindow], ["haiku/high", "jev", HAIKU_MODEL_ID, "high", HAIKU_AUTOCOMPACT_WINDOW_TOKENS]);
  const small = { mechanical: "no", subsystems: "no", score: 3 };
  const contained = await routeEngineer(rowOf(), rig({ triage: JEV, switches: ON, body: reply(small) }).deps);
  assert.deepEqual([contained.route, contained.via, contained.profile?.effort], ["haiku/high", "jev", "high"]);
  const medium = await routeEngineer(rowOf(), rig({ triage: JEV, switches: ON, body: reply({ ...small, low: "subsystems" }) }).deps);
  assert.deepEqual([medium.route, medium.via, medium.profile?.effort], ["sonnet/medium", "jev", "medium"], "subsystems at P(yes) 0.25 is not containment");
  const cross = await routeEngineer(rowOf(), rig({ triage: JEV, switches: ON, body: reply({ ...small, subsystems: "yes" }) }).deps);
  assert.deepEqual([cross.route, cross.via, cross.profile], ["sonnet/high", "jev", null]);
  assert.equal(haiku.calls(), 1);
});

test("#4764 DONE-WHEN 1: a mechanical row the provider says the Acceptance does NOT cover (`covered: no`, as it said on 55 of 55 logged decisions) is routed to Haiku/high; the question is no longer asked", async () => {
  const body = reply({});
  const asked = { ...body, answers: { ...body.answers, covered: choice("no") } };
  const rigged = rig({ triage: JEV, switches: ON, body: asked });
  const routed = await routeEngineer(rowOf(), rigged.deps);
  assert.deepEqual([routed.route, routed.via, routed.profile?.model], ["haiku/high", "jev", HAIKU_MODEL_ID]);
  assert.ok(!("covered" in (rigged.sent[0] as RequestQuestions).questions), "the question is not put to the provider: its answer composed nothing");
  assert.deepEqual(Object.keys(QUESTIONS), ["mechanical", "subsystems", "debugging", "score"]);
});

test("#4764 DONE-WHEN 1: a small single-subsystem row (two files, a command, subsystems no, score 3) is Haiku/high via the provider (#4902), and ONE answer short of that is Sonnet/medium", async () => {
  const given = { mechanical: "no", subsystems: "no", score: 3 };
  const medium = await routeEngineer(rowOf(), rig({ triage: JEV, switches: ON, body: reply(given) }).deps);
  assert.deepEqual([medium.route, medium.via, medium.profile?.model, medium.profile?.effort], ["haiku/high", "jev", HAIKU_MODEL_ID, "high"]);
  const unsure = await routeEngineer(rowOf(), rig({ triage: JEV, switches: ON, body: reply({ ...given, low: "subsystems" }) }).deps);
  assert.deepEqual([unsure.route, unsure.reason], ["sonnet/medium", undefined]);
  const lowScore = await routeEngineer(rowOf(), rig({ triage: JEV, switches: ON, body: reply({ ...given, low: "score" }) }).deps);
  assert.equal(lowScore.route, "sonnet/medium");
  const subsystemsYes = await routeEngineer(rowOf(), rig({ triage: JEV, switches: ON, body: reply({ ...given, subsystems: "yes" }) }).deps);
  assert.equal(subsystemsYes.route, "sonnet/high", "the control: subsystems yes");
  const scoreless = withoutProbabilities(reply(given), "score");
  const noScore = await routeEngineer(rowOf(), rig({ triage: JEV, switches: ON, body: scoreless }).deps);
  assert.equal(noScore.route, "sonnet/high", "the control: no score, not mechanical");
  assert.match(noScore.reason!, /^probabilities not given \(score: the answer carried no readable probabilities\)$/);
});

const assertNotGiven = async (name: keyof Answers, expected: Route) => {
  const unanswered = withoutProbabilities(reply({}), name);
  const routed = await routeEngineer(rowOf(), rig({ triage: JEV, switches: ON, body: unanswered }).deps);
  assert.equal(routed.route, expected, name);
  assert.equal(routed.via, "jev");
  assert.match(routed.reason!, new RegExp(String.raw`^probabilities not given \(${name}: `));
};

test("provider ON with ONE distribution not given: each question's absence composes what its own rule says, and the same row with a fourth file is the control for score", async () => {
  const expected: Record<keyof Answers, Route> = { mechanical: "haiku/high", subsystems: "haiku/high", debugging: "haiku/high", score: "haiku/high" };
  for (const name of Object.keys(QUESTIONS) as (keyof Answers)[]) {
    await assertNotGiven(name, expected[name]);
  }
  const four = rowOf({ body: bodyOf({ region: ["a.ts", "b.ts", "c.ts", "d.ts"] }) });
  const scorelessReply = withoutProbabilities(reply({}), "score");
  const noScore = await routeEngineer(four, rig({ triage: JEV, switches: ON, body: scorelessReply }).deps);
  assert.deepEqual([noScore.route, noScore.profile], ["sonnet/high", null], "mechanical with no score and a Region of four is not small");
});

test("#4875 DONE-WHEN 1: an answer UNDER THE CONFIDENCE FLOOR is not discarded -- every question at confidence 0.5 (under the floor of 0.9) composes the same route as every one at 0.95, and the log keeps what the floor replaced", async () => {
  const sure = rig({ triage: JEV, switches: ON, body: reply({}) });
  const unsure = rig({ triage: JEV, switches: ON, body: reply({ confidence: 0.5 }) });
  const [sureRouted, unsureRouted] = [await routeEngineer(rowOf(), sure.deps), await routeEngineer(rowOf(), unsure.deps)];
  assert.deepEqual([sureRouted.route, unsureRouted.route, unsureRouted.via, unsureRouted.reason], ["haiku/high", "haiku/high", "jev", undefined]);
  const line = unsure.log().find((entry) => entry.answers !== undefined);
  assert.deepEqual(Object.values(line.answers as Record<string, FellBackAnswer>).map((x) => x.fellBack), [true, true, true, true], "the floor still replaced every VALUE: the window and every other reader see what they saw");
  assert.deepEqual(line.answers.mechanical.probabilities, { yes: 0.75, no: 0.25 }, "and the distribution it replaced is on the record");
});

/** The 200 the API answered the first valid request with (2026-10-09T23:10Z): a zero-based, fractional score, and a choice under the floor. Recorded, not invented. */
const RECORDED_SCORE = { type: "score", score: 0.04, confidence: 0.97,
  legend: { 0: "one stated edit in one file", 1: "a few independent edits", 2: "a new small unit with a test", 3: "several subsystems", 4: "a design with open questions" },
  probabilities: { 0: 0.98, 1: 0.01, 2: 0.01, 3: 0.0, 4: 0.0 } };
const RECORDED_MECHANICAL = { type: "choice", choice: "yes", confidence: 0.44, probabilities: { yes: 0.72, no: 0.28 } };

/**
 * A reply under the floor has its value replaced, but its distribution (72% yes here) is still what the route reads.
 */
const RECORDED_200 = { model: "jev-1.13.0", usage: { input_tokens: 426, output_tokens: 46 },
  answers: { mechanical: RECORDED_MECHANICAL, subsystems: choice("no"), debugging: choice("no"), covered: choice("yes"), score: RECORDED_SCORE } };

test("the routing request validates against the API's shape: the score carries `criteria` as an array of its five levels, each choice an object; the recorded 200 is read, not dropped", async () => {
  const rigged = rig({ triage: JEV, switches: ON, body: RECORDED_200, validates: true });
  const routed = await routeEngineer(rowOf(), rigged.deps);
  assert.equal(rigged.calls(), 1);
  assert.equal(violation(rigged.sent[0]), null);
  const { questions } = rigged.sent[0] as TypedQuestions;
  assert.deepEqual(Object.keys(questions), Object.keys(QUESTIONS));
  assert.ok(Array.isArray(questions.score.criteria) && questions.score.criteria.length === 5, "the score's criteria is an array of five");
  assert.deepEqual(questions.score.criteria, QUESTIONS.score.type === "score" ? QUESTIONS.score.levels : null, "in the order the levels are scored, level 1 first");
  for (const name of ["mechanical", "subsystems", "debugging"]) assert.ok(!Array.isArray(questions[name].criteria), `${name}'s criteria is an object`);
  assert.equal(routed.via, "jev");
  const line = rigged.log().find((entry) => entry.answers !== undefined);
  assert.deepEqual([line.via, line.answers.score.value, line.answers.score.fellBack, line.answers.mechanical.fellBack], ["jev", 1, false, true]);
  assert.match(line.answers.mechanical.reason, /yes at 0\.44, under the floor 0\.9/);
  assert.deepEqual(line.answers.mechanical.probabilities, { yes: 0.72, no: 0.28 }, "the full distribution of a choice is in the decision record");
  assert.deepEqual(line.answers.score.probabilities, { 1: 0.98, 2: 0.01, 3: 0.01, 4: 0, 5: 0 }, "and a score's, keyed by the 1-based level its `value` is on");
  assert.equal(routed.route, "haiku/high", "P(mechanical) 0.72 clears 0.65 and P(score <= 2) is 0.99");
  assert.equal(routed.reason, undefined, "every distribution was read, so nothing was not given");
});

test("CONTROL: the same request with the score's `criteria` left off is the API's HTTP 422, every question falls back with it, and the log says so", async () => {
  const rigged = rig({ triage: JEV, switches: ON, body: RECORDED_200, validates: true });
  const noLevels = { ...QUESTIONS, score: { ...QUESTIONS.score, levels: undefined as never } };
  const decision = await decide("model-routing", { state: routeState(rowOf()), questions: noLevels, deps: rigged.deps });
  assert.deepEqual([decision.via, decision.reason], ["none", "the API answered HTTP 422"]);
  assert.match(violation(rigged.sent[0])!, /^score\.criteria/);
  assert.deepEqual(Object.values(decision.answers).map((a) => a.fellBack), [true, true, true, true], "one invalid question rejects the whole request");
  assert.equal(rigged.log()[0].answers.mechanical.reason, "the API answered HTTP 422");
});

test("the recorded 200 with every answer over the floor composes a route the way the 1..5 levels say: level 1 and mechanical is Haiku/high", async () => {
  const body = { ...RECORDED_200, answers: { ...RECORDED_200.answers, mechanical: { ...RECORDED_MECHANICAL, confidence: 0.95 } } };
  const routed = await routeEngineer(rowOf(), rig({ triage: JEV, switches: ON, body, validates: true }).deps);
  assert.deepEqual([routed.route, routed.via, routed.reason], ["haiku/high", "jev", undefined]);
});
