import assert from "node:assert/strict";
import { test } from "node:test";
import { routeEngineer, isTestsFirst, type RouteRow } from "../routes/engineer-route.ts";
import { type RoutingDeclaration } from "../project/project-config.ts";
import { HAIKU_MODEL_ID } from "../worker-profile.ts";
import { CHOICE, JEV, ON, at, bodyOf, reply, rig, routeReply, rowOf } from "./engineer-route-fixture.ts";

const DEFAULTING = JSON.stringify({ "model-routing": true, "routing.haikuDefault": true });
const TESTS_FIRST = (): RouteRow => rowOf({ body: bodyOf({ region: ["src/a.ts", "src/a.test.ts"] }) });
const NO_TEST_FILE = (): RouteRow => rowOf({ body: bodyOf({ region: ["src/a.ts", "src/b.ts"] }) });
async function chooseDefaulting(row: RouteRow, body: unknown, over: { switches?: string; routing?: RoutingDeclaration } = {}) {
  const rigged = rig({ triage: JEV, switches: over.switches ?? DEFAULTING, body });
  return { routed: await routeEngineer(row, { ...rigged.deps, routing: over.routing ?? CHOICE }), rigged };
}

test("#5110 DONE-WHEN 1: a Tests-first row with P(sonnet/high)=0.6 routes Haiku, and with 0.75 it routes Sonnet -- the veto bar is 0.7, with the flag on", async () => {
  const under = await chooseDefaulting(TESTS_FIRST(), routeReply(at("sonnet/high", 0.6)));
  assert.deepEqual([under.routed.route, under.routed.profile?.model, under.routed.picked?.because], ["haiku/high", HAIKU_MODEL_ID, "haiku-default"]);
  assert.equal((await chooseDefaulting(TESTS_FIRST(), routeReply(at("sonnet/high", 0.69)))).routed.route, "haiku/high", "the boundary: 0.69 is under it");
  const over = await chooseDefaulting(TESTS_FIRST(), routeReply(at("sonnet/high", 0.75)));
  assert.deepEqual([over.routed.route, over.routed.via, over.routed.picked?.because], ["sonnet/high", "jev", "jev"]);
  assert.equal((await chooseDefaulting(TESTS_FIRST(), routeReply(at("sonnet/high", 0.7)))).routed.route, "sonnet/high", "0.7 vetoes");
  assert.equal((await chooseDefaulting(TESTS_FIRST(), routeReply(at("sonnet/medium", 0.8)))).routed.route, "sonnet/medium", "any Sonnet route vetoes, not only the dearest");
});

test("#5208: the veto bar is the project's `routing.sonnetVetoMinP` -- at 0.85 a Sonnet pick at P 0.8 does not veto Haiku, at 0.85 it does, and absent it is 0.7", async () => {
  const strict = { ...CHOICE, sonnetVetoMinP: 0.85 };
  assert.equal((await chooseDefaulting(TESTS_FIRST(), routeReply(at("sonnet/high", 0.8)), { routing: strict })).routed.route, "haiku/high", "0.8 is under a 0.85 bar");
  assert.equal((await chooseDefaulting(TESTS_FIRST(), routeReply(at("sonnet/high", 0.85)), { routing: strict })).routed.route, "sonnet/high", "the boundary: 0.85 vetoes");
  assert.equal((await chooseDefaulting(TESTS_FIRST(), routeReply(at("sonnet/high", 0.8)))).routed.route, "sonnet/high", "the control: absent the key, 0.8 clears 0.7");
});

test("#5110 DONE-WHEN 1: a Tests-first row with no usable pick routes Haiku -- the provider failed, answered off-list, or gave no probabilities", async () => {
  const failed = rig({ triage: JEV, switches: DEFAULTING, throws: true });
  assert.equal((await routeEngineer(TESTS_FIRST(), { ...failed.deps, routing: CHOICE })).route, "haiku/high");
  const off = await chooseDefaulting(TESTS_FIRST(), { answers: { ...reply({}).answers, route: { type: "choice", choice: "opus/max", confidence: 0.99, probabilities: { "opus/max": 0.99 } } } });
  assert.equal(off.routed.route, "haiku/high");
  const none = rig({ switches: DEFAULTING });
  assert.equal((await routeEngineer(TESTS_FIRST(), { ...none.deps, routing: CHOICE })).route, "haiku/high", "no provider declared");
});

test("#5110 the flag OFF is today's route, and a row that is not Tests-first or is refused is never defaulted", async () => {
  const pick = routeReply(at("sonnet/high", 0.6));
  const off = await chooseDefaulting(TESTS_FIRST(), pick, { switches: ON });
  assert.deepEqual([off.routed.route, off.routed.via, off.routed.picked?.because], ["sonnet/medium", "fallback", "low-confidence"], "the control: the same reply with the flag off");
  assert.equal((await chooseDefaulting(NO_TEST_FILE(), pick)).routed.route, "sonnet/medium", "no test file in the Region is not Tests-first");
  for (const over of [{ labels: ["lane:ceo"] }, { labels: ["needs:chairman"] }, { body: bodyOf({ region: [".github/workflows/ci.yml", "a.test.ts"] }) }, { body: bodyOf({ region: ["a.test.ts"], acceptance: null }) }]) {
    const refused = await chooseDefaulting(rowOf(over), pick);
    assert.deepEqual([refused.routed.route, refused.routed.via], ["sonnet/high", "refused"], JSON.stringify(over));
  }
  const noHaiku = { ...CHOICE, routes: ["sonnet/medium", "sonnet/high"] as RoutingDeclaration["routes"] };
  assert.equal((await chooseDefaulting(TESTS_FIRST(), pick, { routing: noHaiku })).routed.route, "sonnet/medium", "a project without Haiku has nothing to default to");
});

test("#5110 isTestsFirst reads the Region's files: .test., .spec., test_ and _test names, and not a name that merely contains `test`", () => {
  const first = (...region: string[]) => isTestsFirst({ body: bodyOf({ region }) });
  assert.deepEqual([first("a.test.ts"), first("src/x.spec.mjs"), first("tests/test_x.py"), first("x_test.go")], [true, true, true, true]);
  assert.deepEqual([first("src/testing.ts"), first("src/contest.ts"), first("a.ts")], [false, false, false]);
});
