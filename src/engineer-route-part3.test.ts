/**
 * Split out of `src/engineer-route.test.ts` (part 3) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { type Answer } from "./decision-provider.ts";
import {
  routeCostReading, routeEngineer, acceptPick, isTestsFirst, pickedOf, ROUTE_DATA, routeQuestion,
  type Route, type RouteRow,
} from "./engineer-route.ts";
import { ABSENT_ROUTING, type RoutingDeclaration } from "./project-config.ts";
import { confidenceReading } from "./provider-confidence.ts";
import { tmpDir } from "./lib/tmp-fixture.ts";
import { escalationsNow, instanceRefused } from "./wake.ts";
import { HAIKU_MODEL_ID } from "./worker-profile.ts";

import {
  CHOICE, DAY_MS, DEFAULTING, JEV, NO_TEST_FILE, ON, TESTS_FIRST, armLine, at, bodyOf, choice,
  choose, chooseDefaulting, outcomeOf, redHead, reply, rig, routeReply, rowOf,
} from "./engineer-route.test.support.ts";

test("#4904 DONE-WHEN 1: `traits` mode reproduces today's routes -- the four decide, no route question is sent, and an absent block is the same", async () => {
  const bodies = [reply({}), reply({ mechanical: "no", subsystems: "no", score: 3 }), reply({ mechanical: "no", subsystems: "no", score: 3, low: "subsystems" }), reply({ mechanical: "no", subsystems: "yes", score: 3 }), reply({ debugging: "yes" })];
  const routes: Route[] = [];
  for (const body of bodies) {
    const absent = rig({ triage: JEV, switches: ON, body });
    const traits = rig({ triage: JEV, switches: ON, body });
    const absentRouted = await routeEngineer(rowOf(), { ...absent.deps, routing: ABSENT_ROUTING });
    const traitsRouted = await routeEngineer(rowOf(), { ...traits.deps, routing: { ...CHOICE, question: "traits" } });
    assert.deepEqual(traitsRouted, absentRouted);
    assert.equal(outcomeOf(traits), outcomeOf(absent));
    assert.ok(!outcomeOf(traits).includes("[pick"), "a traits line has no route bracket");
    assert.ok(!("route" in (traits.sent[0] as { questions: object }).questions));
    routes.push(traitsRouted.route);
  }
  assert.deepEqual(routes, ["haiku/high", "haiku/high", "sonnet/medium", "sonnet/high", "sonnet/high"]);
  // A project that dropped Haiku from its routes moves a composed Haiku UP to the next configured route, never down.
  const noHaiku = { ...ABSENT_ROUTING, routes: ["sonnet/medium", "sonnet/high"] as RoutingDeclaration["routes"] };
  assert.equal((await routeEngineer(rowOf(), { ...rig({ triage: JEV, switches: ON }).deps, routing: noHaiku })).route, "sonnet/medium");
});

test("#4904 in `choice` mode the four are still ASKED and still LOGGED, and no longer decide: four clean answers do not hold a Sonnet/high pick, and four contrary ones do not hold a Haiku pick", async () => {
  const dear = await choose(rowOf(), routeReply(at("sonnet/high", 0.9)));
  assert.equal(dear.routed.route, "sonnet/high", "the four say Haiku and the route question says Sonnet/high");
  const cheap = await choose(rowOf(), routeReply(at("haiku/high", 0.9), { debugging: "yes", subsystems: "yes" }));
  assert.equal(cheap.routed.route, "haiku/high", "the four say Sonnet/high and the route question says Haiku");
  const sent = (cheap.rigged.sent[0] as { questions: Record<string, unknown> }).questions;
  assert.deepEqual(Object.keys(sent), ["mechanical", "subsystems", "debugging", "score", "route"], "one call, the four and the route");
  const request = cheap.rigged.log().find((entry) => entry.answers !== undefined);
  assert.deepEqual(Object.keys(request.answers), ["mechanical", "subsystems", "debugging", "score", "route"], "the request line keeps every answer for route-accuracy");
  assert.equal(cheap.rigged.calls(), 1);
});

test("#4904 DONE-WHEN 2: a decision line carries every route's probability, the pick, the route that ran, the reason and the call's duration -- and `route-outcome`'s reader gets them back", async () => {
  const rigged = rig({ triage: JEV, switches: ON, body: routeReply({ "haiku/high": 0.4, "sonnet/medium": 0.25, "sonnet/high": 0.35 }) });
  let clock = 1_000;
  rigged.deps.now = () => { const t = clock; clock += 40; return t; };
  const routed = await routeEngineer(rowOf(), { ...rigged.deps, routing: CHOICE });
  assert.equal(routed.route, "sonnet/medium", "0.4 is under the 0.5 a cheaper pick needs");
  const line = outcomeOf(rigged);
  assert.match(line, /\[pick haiku\/high; ran sonnet\/medium; because low-confidence; P haiku\/high=0\.400 sonnet\/medium=0\.250 sonnet\/high=0\.350; \d+ms\]$/);
  assert.ok(!line.includes("[fallback would be"), "a route the fallback took is not a comparison: the cost guard counts jev lines only");
  const read = pickedOf(line);
  assert.deepEqual([read?.pick, read?.ran, read?.because, read?.probabilities], ["haiku/high", "sonnet/medium", "low-confidence", { "haiku/high": 0.4, "sonnet/medium": 0.25, "sonnet/high": 0.35 }]);
  assert.ok((read?.ms ?? 0) >= 40, "the call's duration, from the injected clock");
  assert.equal(pickedOf("route sonnet/medium window 200k via fallback (x)"), null, "a line from before #4904 has no bracket");
  // The probabilities are also on the request line, as the provider gave them.
  const request = rigged.log().find((entry) => entry.answers !== undefined);
  assert.deepEqual(request.answers.route.probabilities, { "haiku/high": 0.4, "sonnet/medium": 0.25, "sonnet/high": 0.35 });
});

test("#4904 every reason is on the line: jev, low-confidence, invalid-option, override, refused and fallback; and the cost guard still reads the line", async () => {
  const reasons: string[] = [];
  const outcomes: string[] = [];
  const cases: [Partial<RouteRow>, unknown][] = [
    [{}, routeReply(at("sonnet/medium", 0.9))], [{}, routeReply(at("sonnet/high", 0.55))],
    [{}, { answers: { ...reply({}).answers, route: choice("maybe") } }], [{ labels: ["tier:sonnet-high"] }, undefined],
    [{ labels: ["lane:ceo"] }, undefined],
  ];
  for (const [over, body] of cases) {
    const { rigged, picked } = await choose(rowOf(over), body ?? reply({}));
    reasons.push(picked!.because);
    outcomes.push(outcomeOf(rigged));
  }
  const failed = rig({ triage: JEV, switches: ON, throws: true });
  await routeEngineer(rowOf(), { ...failed.deps, routing: CHOICE });
  reasons.push(pickedOf(outcomeOf(failed))!.because);
  assert.deepEqual(reasons, ["jev", "low-confidence", "invalid-option", "override", "refused", "fallback"]);
  // `[fallback would be X]` is still LAST on a provider line, which is what `routeCostReading` anchors on: twenty Sonnet/high picks over a Sonnet/medium fallback still read as costlier.
  const lines = Array.from({ length: 20 }, (_, i) => ({ use: "model-routing", id: `row-${i}`, at: i, outcome: outcomes[0].replace("route sonnet/medium", "route sonnet/high").replace("pick sonnet/medium", "pick sonnet/high") }));
  assert.deepEqual(routeCostReading(lines), { kind: "read", compared: 20, providerMean: 3, fallbackMean: 2, costlier: true });
});

test("#4904 the route question is POSTED valid: an option per configured route of `what`, `signals`, `not_for` and 2-3 examples, the cheapest-route instruction, and the API accepts the request", async () => {
  const { rigged, routed } = await choose(rowOf(), routeReply(at("haiku/high", 0.9)), { validates: true });
  assert.equal(routed.via, "jev", "the API's shape check passed, so the reply was read and not an HTTP 422 fallback");
  const question = (rigged.sent[0] as { questions: { route: { type: string; instructions: string; criteria: Record<string, { what: string; signals: string[]; not_for: string; examples: string[] }> } } }).questions.route;
  assert.equal(question.type, "choice");
  assert.match(question.instructions, /cheapest route that finishes this row in one pass, with no move up to a stronger route/);
  assert.deepEqual(Object.keys(question.criteria), ["haiku/high", "sonnet/medium", "sonnet/high"]);
  for (const [route, option] of Object.entries(question.criteria)) {
    assert.ok(option.what.length > 0 && option.not_for.length > 0 && option.signals.length > 0, route);
    assert.ok(option.examples.length >= 2 && option.examples.length <= 3, `${route}: ${option.examples.length} examples`);
    assert.ok(option.examples.every((e) => /#\d+/.test(e)), `${route}: every example names a row of ours`);
  }
  // A declaration's guidance replaces a route's whole entry and leaves the others.
  const own = { what: "w", signals: ["s"], notFor: "n", examples: ["#1 e", "#2 f"] };
  const custom = routeQuestion({ routes: ["sonnet/medium", "sonnet/high"], guidance: { "sonnet/high": own } }, "sonnet/medium");
  assert.deepEqual((custom as { criteria: Record<string, unknown> }).criteria["sonnet/high"], { what: "w", signals: ["s"], not_for: "n", examples: ["#1 e", "#2 f"] });
  assert.deepEqual((custom as { criteria: Record<string, unknown> }).criteria["sonnet/medium"], { what: ROUTE_DATA["sonnet/medium"].what, signals: ROUTE_DATA["sonnet/medium"].signals, not_for: ROUTE_DATA["sonnet/medium"].notFor, examples: ROUTE_DATA["sonnet/medium"].examples });
});

test("#4904 a Haiku pick the switch refuses is the fallback it would have had -- not Sonnet/high -- and the line says Haiku was refused; acceptPick is pure on its answer", async () => {
  const off = await choose(rowOf(), routeReply(at("haiku/high", 0.9)), { haikuSwitch: '{ "enabled": false }' });
  assert.deepEqual([off.routed.route, off.routed.via, off.picked?.because], ["sonnet/medium", "fallback", "fallback"]);
  assert.match(off.routed.reason!, /Haiku was refused/);
  const answer: Answer = { value: "sonnet/high", confidence: 0.5, probabilities: at("sonnet/high", 0.7), fellBack: false };
  assert.deepEqual(acceptPick(answer, "sonnet/medium", CHOICE), { route: "sonnet/high", via: "jev", because: "jev", why: acceptPick(answer, "sonnet/medium", CHOICE).why });
  assert.equal(acceptPick({ ...answer, probabilities: undefined }, "sonnet/medium", CHOICE).because, "low-confidence", "a pick with no distribution moves nothing");
  assert.equal(acceptPick({ ...answer, confidence: undefined }, "sonnet/medium", CHOICE).because, "invalid-option");
});

test("#4904 with #756: another tracker's row is asked and logged under its OWN id in `choice` mode -- the route question's request line and the outcome line both read row-<key>-<n>", async () => {
  const keyed = await choose(rowOf({ key: "agent-org" }), routeReply(at("haiku/high", 0.8)));
  const ids = [...new Set(keyed.rigged.log().filter((line: { use?: string }) => line.use === "model-routing").map((line: { id: string }) => line.id))];
  assert.deepEqual(ids, ["row-agent-org-4999"], "no line was filed under the first tracker's row-4999");
  assert.equal(keyed.routed.route, "haiku/high");
  // The control: the first tracker's own row keeps row-<n>.
  const own = await choose(rowOf(), routeReply(at("haiku/high", 0.8)));
  assert.deepEqual([...new Set(own.rigged.log().filter((line: { use?: string }) => line.use === "model-routing").map((line: { id: string }) => line.id))], ["row-4999"]);
});

test("#4990: a second start of the same unchanged row asks the provider zero times, runs the first start's route, and logs `route reused` that the confidence reading does not count", async () => {
  for (const routing of [ABSENT_ROUTING, CHOICE]) {
    const rigged = rig({ triage: JEV, switches: ON, body: routeReply(at("sonnet/high", 0.9)) });
    const first = await routeEngineer(rowOf(), { ...rigged.deps, routing });
    const before = confidenceReading(rigged.log(), { now: 1_000, windowMs: DAY_MS });
    const second = await routeEngineer(rowOf(), { ...rigged.deps, routing });
    assert.equal(rigged.calls(), 1, `${routing.question}: the first start asked, the second did not`);
    assert.deepEqual(second, first, `${routing.question}: the reused route is the logged one`);
    assert.equal(outcomeOf(rigged), "route reused", routing.question);
    assert.deepEqual(confidenceReading(rigged.log(), { now: 1_000, windowMs: DAY_MS }), before, `${routing.question}: the reused line counts for nothing`);
  }
});

test("#4990: a changed label or a changed Region asks again, and a start the provider did not answer is never remembered", async () => {
  const rigged = rig({ triage: JEV, switches: ON });
  await routeEngineer(rowOf(), rigged.deps);
  await routeEngineer(rowOf({ labels: ["ready", "area:docs"] }), rigged.deps);
  assert.equal(rigged.calls(), 2, "a changed label asks again");
  await routeEngineer(rowOf({ labels: ["ready", "area:docs"], body: bodyOf({ region: ["src/a.ts", "src/b.ts", "src/c.ts"] }) }), rigged.deps);
  assert.equal(rigged.calls(), 3, "a changed Region asks again");
  const failing = rig({ triage: JEV, switches: ON, throws: true });
  await routeEngineer(rowOf(), failing.deps);
  await routeEngineer(rowOf(), failing.deps);
  assert.equal(failing.calls(), 2, "the control: a call that failed is the fallback, and the next start asks again");
});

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

test("#5110 DONE-WHEN 1: with the flag, three failing heads move a Haiku start to a fresh Sonnet session, and two do not; off, two do", () => {
  const two = [armLine("worker-1", 1), redHead(1, "a"), redHead(1, "b")].join("\n");
  const three = [two, redHead(1, "c")].join("\n");
  assert.deepEqual(escalationsNow(two, ["worker-1"], () => null, { on: true }), [], "two failing heads are not three");
  const moved = escalationsNow(three, ["worker-1"], () => null, { on: true });
  assert.deepEqual(moved.map((e) => [e.row, e.session]), [[1, "worker-1"]]);
  assert.match(moved[0].reason, /failed CI 3 times \(the cap is 3\)/);
  assert.equal(escalationsNow(two, ["worker-1"], () => null).length, 1, "the control: with the flag off the cap stays 2");
});

test("#5110 DONE-WHEN 1: with the flag, a refusal moves a Haiku start at once, once per row, and never a Sonnet one", () => {
  const record = armLine("worker-1", 1);
  const refused = () => true;
  assert.match(escalationsNow(record, ["worker-1"], () => null, { on: true, refused })[0].reason, /refused/);
  assert.deepEqual(escalationsNow(record, ["worker-1"], () => null, { on: false, refused }), [], "off, a refusal is not evidence");
  assert.deepEqual(escalationsNow(record, ["worker-1"], () => null, { on: true, refused: () => false }), []);
  const done = [record, JSON.stringify({ kind: "escalation", at: 3, row: 1, session: "worker-1", reason: "x" })].join("\n");
  assert.deepEqual(escalationsNow(done, ["worker-1"], () => null, { on: true, refused }), [], "once per row");
  const sonnet = JSON.stringify({ kind: "arm", at: 1, session: "worker-2", row: 2, model: "claude-sonnet-5-5" });
  assert.deepEqual(escalationsNow(sonnet, ["worker-2"], () => null, { on: true, refused }), []);
});

test("#5110 instanceRefused reads the named session's stop_reason: a refusal is true, an ordinary end is false, and another session's refusal is not this one's", () => {
  const dir = tmpDir("refused-");
  const project = join(dir, "p");
  mkdirSync(project);
  const turn = (stop: string) => JSON.stringify({ type: "assistant", message: { id: "m1", role: "assistant", stop_reason: stop, usage: { input_tokens: 1, output_tokens: 1 } } });
  const transcript = (who: string, stop: string) => `${JSON.stringify({ type: "user", message: { role: "user", content: `You are \`${who}\`` } })}\n${turn(stop)}\n`;
  const reader = { readText: (file: string) => readFileSync(file, "utf8"), readHead: (file: string) => readFileSync(file, "utf8") };
  writeFileSync(join(project, "a.jsonl"), transcript("worker-77", "refusal"));
  writeFileSync(join(project, "b.jsonl"), transcript("worker-78", "end_turn"));
  assert.equal(instanceRefused("worker-77", dir, reader), true);
  assert.equal(instanceRefused("worker-78", dir, reader), false, "the control: an ordinary end of turn");
  assert.equal(instanceRefused("worker-none", dir, reader), false, "no transcript names it");
  writeFileSync(join(project, "c.jsonl"), `${transcript("worker-79", "refusal")}${turn("end_turn")}\n`);
  assert.equal(instanceRefused("worker-79", dir, reader), false, "a refusal earlier, then a normal end: the latest response decides");
  writeFileSync(join(project, "d.jsonl"), `${transcript("worker-80", "end_turn")}${turn("refusal")}\n`);
  assert.equal(instanceRefused("worker-80", dir, reader), true, "a normal end earlier, then a refusal: refused now");
});
