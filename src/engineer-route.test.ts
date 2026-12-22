// #4629: the engineer route. A fake `fetch`, a fake key, a fixture row and a temp directory only: no network, no real key, no corpus.
// EVERY CLAIM HAS ITS NEGATIVE CONTROL: the route beside the row one answer away from it, and the provider-on case beside the four ways the provider is not asked.
// no-token: gh -- nothing here calls `gh`; every dependency is injected
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { decide, MAX_STATE_BYTES } from "./decision-provider.ts";
import {
  composeRoute, HAIKU_MAX_P_DEBUGGING, HAIKU_MAX_P_SUBSYSTEMS, HAIKU_MIN_P_MECHANICAL,
  HAIKU_MIN_P_SCORE, HAIKU_MIN_P_SMALL, MEDIUM_MAX_P_SUBSYSTEMS, MEDIUM_MIN_P_SCORE, scoreAtMost,
  type Readings, fallbackRoute, recordRouteOutcome, routeEngineer, routeState, QUESTIONS,
  type Answers, type Route, type RouteRow,
} from "./engineer-route.ts";
import { tmpDir } from "./lib/tmp-fixture.ts";
import { ROUTE_AHEAD, routesForStarts, spawnClaimer } from "./wake/release-line-and-seats.ts";
import {
  AUTOCOMPACT_WINDOW_TOKENS, HAIKU_AUTOCOMPACT_WINDOW_TOKENS, HAIKU_MODEL_ID,
} from "./worker-profile.ts";
import {
  ABSENT_SNAPSHOT, CLEAN, JEV, MANY, ON, RECORDED_200, RECORDED_MECHANICAL, ROUTED,
  SECRET_BODY_TEXT, SMALL, WIDE_BODY, atLevel, bodyOf, choice, isOutcomeLine, levelsOf, reply,
  rig, routedIdsOf, rowOf, violation, withTriage, withoutProbabilities,
} from "./engineer-route.test.support.ts";

// --- composeRoute: pure, on the provider's probabilities (#4875 on #4764) ---

test("composeRoute: mechanical and a score probably at most 3 is Haiku/high (a11ign#4877); the readings one step away are not, and each lands where its own rule says", () => {
  assert.equal(composeRoute(CLEAN, SMALL), "haiku/high");
  assert.equal(composeRoute({ ...CLEAN, score: atLevel(1, 0.9) }, SMALL), "haiku/high");
  assert.equal(composeRoute({ ...CLEAN, score: atLevel(3, 0.9) }, SMALL), "haiku/high", "score 3 IS a Haiku row now (HAIKU_MAX_SCORE, #4877); it routed sonnet/medium at 2");
  assert.equal(composeRoute({ ...CLEAN, score: atLevel(4, 0.9) }, SMALL), "sonnet/high", "one level above the limit stays off Haiku, mechanical or not");
  assert.equal(composeRoute({ ...CLEAN, mechanical: 0.05 }, SMALL), "haiku/high", "a non-mechanical score 2 IS Haiku's on size (#4902): mechanical is a logged signal, not a gate");
  assert.equal(composeRoute({ ...CLEAN, mechanical: null }, SMALL), "haiku/high", "mechanical not given changes nothing for a scored row");
  assert.equal(composeRoute({ ...CLEAN, mechanical: 0.05, score: atLevel(4, 0.9) }, SMALL), "sonnet/high", "the control: size is the gate, so a non-mechanical score 4 is not lowered");
  assert.equal(composeRoute({ ...CLEAN, debugging: 0.95 }, SMALL), "sonnet/high", "debugging an unknown failure holds every rung");
});

test("composeRoute DONE-WHEN 1 (#4902): each threshold is a boundary, held to its own side, and none is the old confidence floor (a yes/no at 0.65 has a confidence of 0.3)", () => {
  assert.deepEqual([HAIKU_MIN_P_SMALL, HAIKU_MIN_P_SCORE, HAIKU_MAX_P_SUBSYSTEMS, HAIKU_MAX_P_DEBUGGING, MEDIUM_MIN_P_SCORE, MEDIUM_MAX_P_SUBSYSTEMS], [0.6, 0.9, 0.1, 0.25, 0.6, 0.5], "the chairman's values (#4902)");
  assert.equal(HAIKU_MIN_P_MECHANICAL, 0.65, "the one place mechanical still decides: an unscored row in a small Region");
  const at = (over: Partial<Readings>) => composeRoute({ ...CLEAN, mechanical: 0.05, ...over }, SMALL);
  const contained = levelsOf({ 1: 0.025, 2: 0.025, 3: 0.85 }); // P(score <= 2) 0.05, P(score <= 3) exactly 0.9: only the containment rule can take it
  assert.equal(at({ score: levelsOf({ 1: 0.3, 2: 0.3 }) }), "haiku/high", "P(score <= 2) of exactly 0.6, summed over TWO levels, qualifies on size");
  assert.equal(at({ score: levelsOf({ 1: 0.3, 2: 0.29 }) }), "sonnet/medium", "0.59 does not, and falls to the medium rule");
  assert.equal(at({ score: contained, subsystems: 0.1, debugging: 0.25 }), "haiku/high", "P(score <= 3) 0.9, subsystems 0.1 and debugging 0.25 are each AT their bound, and qualify");
  assert.equal(at({ score: levelsOf({ 1: 0.025, 2: 0.025, 3: 0.84 }), subsystems: 0.05, debugging: 0.05 }), "sonnet/medium", "P(score <= 3) of 0.89 is under 0.9");
  assert.equal(at({ score: contained, subsystems: 0.11, debugging: 0.05 }), "sonnet/medium", "subsystems just over 0.1");
  assert.equal(at({ score: contained, subsystems: 0.05, debugging: 0.26 }), "sonnet/medium", "debugging just over 0.25");
  assert.equal(at({ score: contained, subsystems: null, debugging: 0.05 }), "sonnet/medium", "subsystems not given is not containment");
  assert.equal(at({ score: contained, subsystems: 0.05, debugging: null }), "sonnet/medium", "debugging not given is not containment");
  assert.equal(at({ score: levelsOf({ 1: 0.2, 2: 0.2, 3: 0.2 }) }), "sonnet/medium", "P(score <= 3) of 0.6 is the medium rule's");
  assert.equal(at({ score: levelsOf({ 1: 0.2, 2: 0.2, 3: 0.19 }) }), "sonnet/high", "0.59 does not qualify for medium");
  assert.equal(at({ score: contained, subsystems: 0.49, debugging: 0.05 }), "sonnet/medium", "P(subsystems) under 0.5 passes the medium rule");
  assert.equal(at({ score: contained, subsystems: 0.5, debugging: 0.05 }), "sonnet/high", "and AT 0.5 does not: the bound is strict");
  assert.equal(at({ debugging: 0.49 }), "haiku/high", "a size-qualified row is held only by the debugging hold");
  assert.equal(at({ debugging: 0.5 }), "sonnet/high", "P(debugging) at 0.5 holds the row at the top");
});

test("composeRoute DONE-WHEN 1: a score split across ADJACENT levels is read as the sum, so 0.3 at level 2, 0.3 at level 3 and 0.35 at level 4 is not Haiku's but is a Sonnet/medium row though no level is likely", () => {
  const split = levelsOf({ 2: 0.3, 3: 0.3, 4: 0.35 });
  assert.deepEqual([scoreAtMost(split, 2), scoreAtMost(split, 3)], [0.325, 0.625], "P(<=2) is level 1's 0.025 of the remainder plus level 2's 0.3; P(<=3) adds level 3's 0.3");
  assert.equal(composeRoute({ ...CLEAN, score: split }, SMALL), "sonnet/medium", "P(score <= 3) is over 0.6 and under Haiku's 0.9, mechanical or not");
  assert.equal(composeRoute({ ...CLEAN, score: levelsOf({ 2: 0.3, 3: 0.25, 4: 0.4 }) }, SMALL), "sonnet/high", "the control: the same shape with 0.4 above level 3 is P(score <= 3) of 0.575");
});

test("composeRoute: mechanical with the score NOT GIVEN is Haiku/high only when the Region names at most 3 files; a non-mechanical row with no score never lowers", () => {
  const unscored = { ...CLEAN, score: null };
  assert.equal(composeRoute(unscored, { regionFiles: 3 }), "haiku/high");
  assert.equal(composeRoute(unscored, { regionFiles: 1 }), "haiku/high");
  assert.equal(composeRoute(unscored, MANY), "sonnet/high", "a fourth file (or a directory, which counts as four) is not a small Region");
  assert.equal(composeRoute(unscored, { regionFiles: 0 }), "sonnet/high", "a Region that names nothing is not small, it is unread");
  for (const readings of [{ ...unscored, mechanical: 0.05 }, { ...unscored, mechanical: null }]) {
    assert.equal(composeRoute(readings, SMALL), "sonnet/high", JSON.stringify(readings));
  }
});

test("composeRoute: a score probably at most 3 with subsystems NOT probably yes is Sonnet/medium; a probable yes, a higher score and no score are Sonnet/high", () => {
  const medium: Readings = { mechanical: 0.05, subsystems: 0.3, debugging: 0.05, score: atLevel(3, 0.9) };
  assert.equal(composeRoute(medium, SMALL), "sonnet/medium");
  assert.equal(composeRoute({ ...medium, subsystems: null }, SMALL), "sonnet/medium", "subsystems not given passes");
  assert.equal(composeRoute({ ...medium, debugging: null }, SMALL), "sonnet/medium", "only a probable debugging YES holds a row");
  assert.equal(composeRoute({ ...medium, score: atLevel(1, 0.9) }, MANY), "haiku/high", "a scored row is Haiku's on size, whatever the Region names (the Region only gates an unscored one)");
  for (const flipped of [{ subsystems: 0.9 }, { debugging: 0.9 }, { score: atLevel(4, 0.9) }, { score: atLevel(5, 0.9) }, { score: null }]) {
    assert.equal(composeRoute({ ...medium, ...flipped }, SMALL), "sonnet/high", JSON.stringify(flipped));
  }
});

// --- the state ---

test("routeState: title, Region entries, Acceptance text and Done-when items -- never the body -- and under the byte limit", () => {
  const row = rowOf({ body: bodyOf({ extra: `${SECRET_BODY_TEXT}\n\n`, region: ["atomaut:src/a.ts", "- `src/b.ts`"], doneWhen: ["1. First.", "- Second."] }) });
  const state = routeState(row);
  assert.deepEqual(Object.keys(state).sort(), ["acceptance", "doneWhen", "region", "title"]);
  assert.deepEqual(state.region, ["atomaut:src/a.ts", "src/b.ts"]);
  assert.deepEqual(state.doneWhen, ["First.", "Second."]);
  assert.equal(state.acceptance, "pnpm test");
  assert.ok(!JSON.stringify(state).includes(SECRET_BODY_TEXT));
  const huge = routeState(rowOf({ title: "t".repeat(5000), body: bodyOf({ region: Array.from({ length: 50 }, (_, i) => `src/${"x".repeat(400)}${i}.ts`), acceptance: "pnpm test ".repeat(500), doneWhen: Array.from({ length: 40 }, () => "d".repeat(900)) }) }));
  assert.ok(Buffer.byteLength(JSON.stringify(huge)) <= MAX_STATE_BYTES, "a worst-case row is trimmed to what decide will send");
});

// --- the fallback: no provider ---

test("fallbackRoute: at most 3 files and a command Acceptance is Sonnet/medium; a fourth file, a directory, or no command is Sonnet/high; never Haiku", () => {
  assert.equal(fallbackRoute(rowOf({ body: bodyOf({ region: ["a.ts", "b.ts", "c.ts"] }) })), "sonnet/medium");
  assert.equal(fallbackRoute(rowOf({ body: bodyOf({ region: ["a.ts", "b.ts", "c.ts", "d.ts"] }) })), "sonnet/high");
  assert.equal(fallbackRoute(rowOf({ body: bodyOf({ region: ["src/"] }) })), "sonnet/high", "a directory names every file under it");
  assert.equal(fallbackRoute(rowOf({ body: bodyOf({ acceptance: null }) })), "sonnet/high");
  assert.equal(fallbackRoute(rowOf({ body: "no sections at all" })), "sonnet/high", "an unreadable row is the ordinary profile, not medium");
  assert.notEqual(fallbackRoute(rowOf({ title: "rename one thing", body: bodyOf({ region: ["a.ts"], doneWhen: ["1. Renamed."] }) })), "haiku/high");
});

test("provider ABSENT: the fallback route, the provider asked zero times, no key read", async () => {
  const rigged = rig({ switches: ON });
  const small = await routeEngineer(rowOf(), rigged.deps);
  assert.deepEqual([small.route, small.via, small.profile?.model, small.profile?.effort, small.profile?.autocompactWindow], ["sonnet/medium", "fallback", "sonnet", "medium", AUTOCOMPACT_WINDOW_TOKENS]);
  const big = await routeEngineer(rowOf({ body: bodyOf({ region: ["a", "b", "c", "d"] }) }), rigged.deps);
  assert.deepEqual([big.route, big.via, big.profile], ["sonnet/high", "fallback", null]);
  assert.equal(rigged.calls(), 0);
  assert.deepEqual(rigged.reads, []);
});

test("provider ABSENT: the route, its profile and its log line are byte-for-byte what they were before the criteria were structured (#4752)", async () => {
  const shapes = [["src/a.ts", "src/a.test.ts"], ["src/"], ["a", "b", "c", "d"]];
  const seen = [];
  for (const region of shapes) {
    const rigged = rig({ switches: ON });
    const routed = await routeEngineer(rowOf({ body: bodyOf({ region }) }), rigged.deps);
    seen.push({ region, routed, log: rigged.log(), calls: rigged.calls(), reads: rigged.reads });
  }
  assert.equal(JSON.stringify(seen), ABSENT_SNAPSHOT);
});

test("provider on but KEY MISSING, USE OFF, REFUSING or TIMING OUT: each takes the fallback and none throws", async () => {
  const keyMissing = rig({ triage: JEV, switches: ON });
  keyMissing.deps.readKey = () => { throw new Error("ENOENT"); };
  const off = rig({ triage: JEV });
  const refusing = rig({ triage: JEV, switches: ON, body: { error: "refused" } });
  const failing = rig({ triage: JEV, switches: ON, throws: true });
  for (const [name, rigged] of Object.entries({ keyMissing, off, refusing, failing })) {
    const routed = await routeEngineer(rowOf(), rigged.deps);
    assert.deepEqual([routed.route, routed.via], ["sonnet/medium", "fallback"], name);
  }
  assert.equal(off.calls(), 0, "a use that is off asks nobody");
  assert.equal(failing.calls(), 1, "the control: a use that is on DID ask");
});

// --- the provider on (a fake fetch) ---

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
  assert.ok(!("covered" in (rigged.sent[0] as { questions: object }).questions), "the question is not put to the provider: its answer composed nothing");
  assert.deepEqual(Object.keys(QUESTIONS), ["mechanical", "subsystems", "debugging", "score"]);
});

test("#4764 DONE-WHEN 1: a small single-subsystem row (two files, a command, subsystems no, score 3) is Haiku/high via the provider (#4902), and ONE answer short of that is Sonnet/medium", async () => {
  const given = { mechanical: "no", subsystems: "no", score: 3 };
  const medium = await routeEngineer(rowOf(), rig({ triage: JEV, switches: ON, body: reply(given) }).deps);
  assert.deepEqual([medium.route, medium.via, medium.profile?.model, medium.profile?.effort], ["haiku/high", "jev", HAIKU_MODEL_ID, "high"]);
  // The answers the provider was NOT sure of (live: `subsystems` 28 of 49, `score` 31 of 49) are why the route was pinned. At a confidence of 0.5 a `no` is still P(yes) = 0.25 and a level 3
  // still P(score <= 3) = 0.8, so neither is discarded any more (#4875), and the reason says nothing was missing.
  const unsure = await routeEngineer(rowOf(), rig({ triage: JEV, switches: ON, body: reply({ ...given, low: "subsystems" }) }).deps);
  assert.deepEqual([unsure.route, unsure.reason], ["sonnet/medium", undefined]);
  assert.equal((await routeEngineer(rowOf(), rig({ triage: JEV, switches: ON, body: reply({ ...given, low: "score" }) }).deps)).route, "sonnet/medium");
  assert.equal((await routeEngineer(rowOf(), rig({ triage: JEV, switches: ON, body: reply({ ...given, subsystems: "yes" }) }).deps)).route, "sonnet/high", "the control: subsystems yes");
  const noScore = await routeEngineer(rowOf(), rig({ triage: JEV, switches: ON, body: withoutProbabilities(reply(given), "score") }).deps);
  assert.equal(noScore.route, "sonnet/high", "the control: no score, not mechanical");
  assert.match(noScore.reason!, /^probabilities not given \(score: the answer carried no readable probabilities\)$/);
});

test("provider ON with ONE distribution not given: each question's absence composes what its own rule says, and the same row with a fourth file is the control for score", async () => {
  const expected: Record<keyof Answers, Route> = { mechanical: "haiku/high", subsystems: "haiku/high", debugging: "haiku/high", score: "haiku/high" };
  for (const name of Object.keys(QUESTIONS) as (keyof Answers)[]) {
    const routed = await routeEngineer(rowOf(), rig({ triage: JEV, switches: ON, body: withoutProbabilities(reply({}), name) }).deps);
    assert.equal(routed.route, expected[name], name);
    assert.equal(routed.via, "jev");
    assert.match(routed.reason!, new RegExp(`^probabilities not given \\(${name}: `));
  }
  const four = rowOf({ body: bodyOf({ region: ["a.ts", "b.ts", "c.ts", "d.ts"] }) });
  const noScore = await routeEngineer(four, rig({ triage: JEV, switches: ON, body: withoutProbabilities(reply({}), "score") }).deps);
  assert.deepEqual([noScore.route, noScore.profile], ["sonnet/high", null], "mechanical with no score and a Region of four is not small");
});

test("#4875 DONE-WHEN 1: an answer UNDER THE CONFIDENCE FLOOR is not discarded -- every question at confidence 0.5 (under the floor of 0.9) composes the same route as every one at 0.95, and the log keeps what the floor replaced", async () => {
  const sure = rig({ triage: JEV, switches: ON, body: reply({}) });
  const unsure = rig({ triage: JEV, switches: ON, body: reply({ confidence: 0.5 }) });
  const [sureRouted, unsureRouted] = [await routeEngineer(rowOf(), sure.deps), await routeEngineer(rowOf(), unsure.deps)];
  assert.deepEqual([sureRouted.route, unsureRouted.route, unsureRouted.via, unsureRouted.reason], ["haiku/high", "haiku/high", "jev", undefined]);
  const line = unsure.log().find((entry) => entry.answers !== undefined);
  assert.deepEqual(Object.values(line.answers as Record<string, { fellBack: boolean }>).map((x) => x.fellBack), [true, true, true, true], "the floor still replaced every VALUE: the window and every other reader see what they saw");
  assert.deepEqual(line.answers.mechanical.probabilities, { yes: 0.75, no: 0.25 }, "and the distribution it replaced is on the record");
});

test("a composed Haiku is still refused by the Haiku switch: switch off gives Sonnet/high and says why; the same row with the switch on gets Haiku", async () => {
  const off = await routeEngineer(rowOf(), rig({ triage: JEV, switches: ON, haikuSwitch: '{ "enabled": false }' }).deps);
  assert.deepEqual([off.route, off.profile], ["sonnet/high", null]);
  assert.match(off.why, /switch is off/);
  assert.equal((await routeEngineer(rowOf(), rig({ triage: JEV, switches: ON }).deps)).route, "haiku/high");
});

// --- the wire: what is POSTED, validated against the API's own schema (agent-org#564) ---

test("the routing request validates against the API's shape: the score carries `criteria` as an array of its five levels, each choice an object; the recorded 200 is read, not dropped", async () => {
  const rigged = rig({ triage: JEV, switches: ON, body: RECORDED_200, validates: true });
  const routed = await routeEngineer(rowOf(), rigged.deps);
  assert.equal(rigged.calls(), 1);
  assert.equal(violation(rigged.sent[0]), null);
  const { questions } = rigged.sent[0] as { questions: Record<string, { type: string; criteria: unknown }> };
  assert.deepEqual(Object.keys(questions), Object.keys(QUESTIONS));
  assert.ok(Array.isArray(questions.score.criteria) && questions.score.criteria.length === 5, "the score's criteria is an array of five");
  assert.deepEqual(questions.score.criteria, QUESTIONS.score.type === "score" ? QUESTIONS.score.levels : null, "in the order the levels are scored, level 1 first");
  for (const name of ["mechanical", "subsystems", "debugging"]) assert.ok(!Array.isArray(questions[name].criteria), `${name}'s criteria is an object`);
  // The provider answered: a zero-based 0.04 is level 1, and the row is NOT a fallback. The mechanical answer at 0.44 is under the 0.9 floor, so its VALUE was replaced -- but its
  // distribution, 72% yes, is what the route reads (#4875): this recorded 200 was a Sonnet/medium row under the floor and is a Haiku one on its probabilities.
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
  const decision = await decide("model-routing", routeState(rowOf()), noLevels, rigged.deps);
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

// --- #4875 DONE-WHEN 1, end to end: the provider's probabilities through `routeEngineer`, at a confidence the old floor discarded ---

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
  assert.equal((await routeEngineer(rowOf(), rig({ triage: JEV, switches: ON, body: reply(scattered) }).deps)).route, "sonnet/high", "the control: P(score <= 3) of 0.55 is under 0.6");
});

test("#4902 DONE-WHEN 1: a row with P(mechanical) = 0.5 and P(score <= 3) 0.94 routes to Haiku/high: mechanical is not a gate, size and containment are", async () => {
  const body = reply({ p: { mechanical: 0.45, subsystems: 0.05, debugging: 0.19, score: { 1: 0.1, 2: 0.2, 3: 0.64, 4: 0.04, 5: 0.02 } } });
  const routed = await routeEngineer(rowOf(), rig({ triage: JEV, switches: ON, body }).deps);
  assert.deepEqual([routed.route, routed.via, routed.profile?.model], ["haiku/high", "jev", HAIKU_MODEL_ID]);
  assert.match(routed.why, /P\(mechanical=yes\)=0\.450, .*P\(score<=3\)=0\.940/);
  const crossing = reply({ p: { mechanical: 0.45, subsystems: 0.3, debugging: 0.19, score: { 1: 0.1, 2: 0.2, 3: 0.63, 4: 0.05, 5: 0.02 } } });
  assert.equal((await routeEngineer(rowOf(), rig({ triage: JEV, switches: ON, body: crossing }).deps)).route, "sonnet/medium", "P(score <= 3) 0.93 with P(subsystems) 0.3 is Sonnet/medium");
  const large = reply({ p: { mechanical: 0.45, subsystems: 0.05, debugging: 0.19, score: { 1: 0.05, 2: 0.1, 3: 0.1, 4: 0.5, 5: 0.25 } } });
  assert.equal((await routeEngineer(rowOf(), rig({ triage: JEV, switches: ON, body: large }).deps)).route, "sonnet/high", "P(score <= 3) 0.25 is Sonnet/high");
});

test("#4875 DONE-WHEN 1: the absolute refusals hold at ANY probability -- lane:ceo, needs:chairman, a workflows Region and no Acceptance command are never asked, however sure", async () => {
  const sure = reply({ p: { mechanical: 1, subsystems: 0, debugging: 0, score: { 1: 1 } } });
  const refused: [string, RouteRow][] = [
    ["lane:ceo", rowOf({ labels: ["ready", "lane:ceo"] })],
    ["needs:chairman", rowOf({ labels: ["ready", "needs:chairman"] })],
    ["a workflows Region", rowOf({ body: bodyOf({ region: [".github/workflows/ci.yml"] }) })],
    ["no Acceptance command", rowOf({ body: bodyOf({ acceptance: null }) })],
  ];
  for (const [why, row] of refused) {
    const rigged = rig({ triage: JEV, switches: ON, body: sure });
    const routed = await routeEngineer(row, rigged.deps);
    assert.deepEqual([routed.route, routed.via, routed.profile, rigged.calls()], ["sonnet/high", "refused", null, 0], why);
  }
  assert.equal((await routeEngineer(rowOf(), rig({ triage: JEV, switches: ON, body: sure }).deps)).route, "haiku/high", "the control: the same reply, on a row nothing refuses");
});

test("#4875 DONE-WHEN 1: the decision record keeps every question's FULL probabilities -- a choice's by option, the score's by 1-based level -- whether or not the floor replaced the value", async () => {
  const rigged = rig({ triage: JEV, switches: ON, body: reply(ROUTED["0.8 mechanical, P(score <= 2) 0.7"]) });
  await routeEngineer(rowOf(), rigged.deps);
  const { answers } = rigged.log().find((entry) => entry.answers !== undefined);
  assert.deepEqual(answers.mechanical.probabilities, { yes: 0.8, no: 0.19999999999999996 });
  assert.deepEqual(Object.keys(answers.score.probabilities), ["1", "2", "3", "4", "5"], "a score's keys are the levels its `value` is on, not the API's zero-based positions");
  assert.deepEqual(Object.values(answers.score.probabilities), [0.3, 0.4, 0.2, 0.1, 0]);
  assert.deepEqual((Object.values(answers) as { fellBack: boolean }[]).map((a) => a.fellBack), [true, true, true, true], "the control: the floor replaced every value, and the probabilities are there anyway");
});

test("#4875 `decide` keeps a distribution only when it is one this question could have: unknown keys, a value over 1 or a total well over 1 drop it whole, and an empty record is not given", async () => {
  const ask = async (mechanical: unknown, score: unknown) => {
    const rigged = rig({ triage: JEV, switches: ON, body: { answers: { ...reply({}).answers, mechanical, score } } });
    return (await decide("model-routing", routeState(rowOf()), QUESTIONS, rigged.deps)).answers;
  };
  const choiceWith = (probabilities: unknown) => ({ type: "choice", choice: "yes", confidence: 0.95, probabilities });
  const scoreWith = (probabilities: unknown) => ({ type: "score", score: 1.04, confidence: 0.95, probabilities });
  const good = await ask(choiceWith({ yes: 0.8, no: 0.2 }), scoreWith({ 0: 0.1, 1: 0.7, 2: 0.2, 3: 0, 4: 0 }));
  assert.deepEqual(good.mechanical.probabilities, { yes: 0.8, no: 0.2 }, "the control: a distribution that is one is kept");
  assert.deepEqual(good.score.probabilities, { 1: 0.1, 2: 0.7, 3: 0.2, 4: 0, 5: 0 }, "and a score's zero-based positions move onto the 1..5 levels `value` is on");
  assert.deepEqual([good.mechanical.value, good.score.value], ["yes", 2], "the value is read as it always was");
  for (const [what, probabilities] of [["an option the question does not have", { yes: 0.5, maybe: 0.5 }], ["a probability over 1", { yes: 1.2, no: 0 }], ["a negative one", { yes: 1.1, no: -0.1 }],
    ["a total well over 1", { yes: 0.9, no: 0.9 }], ["a non-number", { yes: "0.8", no: 0.2 }], ["an empty record", {}], ["an array", [0.8, 0.2]], ["nothing", undefined]] as const) {
    const answer = (await ask(choiceWith(probabilities), scoreWith({}))).mechanical;
    assert.deepEqual([what, answer.probabilities, answer.value], [what, undefined, "yes"], "the answer is still read; only its distribution is not given");
  }
  for (const [what, probabilities] of [["a sixth position", { 0: 0.5, 5: 0.5 }], ["a key that is not a position", { first: 1 }], ["a negative position", { "-1": 0.5, 0: 0.5 }], ["a fractional one", { 0.5: 1 }]] as const) {
    assert.equal((await ask(choiceWith({ yes: 0.8, no: 0.2 }), scoreWith(probabilities))).score.probabilities, undefined, what);
  }
  const rounded = await ask(choiceWith({ yes: 0.51, no: 0.51 }), scoreWith({}));
  assert.deepEqual(rounded.mechanical.probabilities, { yes: 0.51, no: 0.51 }, "a total a little over 1 is a rounded distribution and is kept");
});

// --- overrides win ---

test("`tier:haiku` decides before the provider is asked, and the provider's contrary answer does not move it", async () => {
  const rigged = rig({ triage: JEV, switches: ON, body: reply({ debugging: "yes" }) });
  const labelled = await routeEngineer(rowOf({ labels: ["ready", "tier:haiku"] }), rigged.deps);
  assert.deepEqual([labelled.route, labelled.via, labelled.profile?.model], ["haiku/high", "override", HAIKU_MODEL_ID]);
  assert.equal(rigged.calls(), 0);
  assert.equal((await routeEngineer(rowOf(), rigged.deps)).route, "sonnet/high", "the control: the same row unlabelled is routed by the (contrary) answers");
  assert.equal(rigged.calls(), 1);
});

test("`tier:haiku` keeps its refusals: lane:ceo, needs:chairman, a workflows Region and no command each give the ordinary profile, and the provider is not asked", async () => {
  const refused: Partial<RouteRow>[] = [
    { labels: ["tier:haiku", "lane:ceo"] }, { labels: ["tier:haiku", "needs:chairman"] },
    { labels: ["tier:haiku"], body: bodyOf({ region: [".github/workflows/ci.yml"] }) }, { labels: ["tier:haiku"], body: bodyOf({ acceptance: null }) },
  ];
  const rigged = rig({ triage: JEV, switches: ON });
  for (const over of refused) {
    const routed = await routeEngineer(rowOf(over), rigged.deps);
    assert.deepEqual([routed.route, routed.via, routed.profile], ["sonnet/high", "override", null], JSON.stringify(over));
  }
  assert.equal(rigged.calls(), 0);
  assert.equal((await routeEngineer(rowOf({ labels: ["tier:haiku"] }), rigged.deps)).route, "haiku/high", "the control: none of the four is the same row");
});

test("a row nothing may lower is never asked: lane:ceo, needs:chairman, a workflows Region, no command Acceptance, and not even the fallback's Sonnet/medium", async () => {
  const rigged = rig({ triage: JEV, switches: ON });
  for (const over of [{ labels: ["lane:ceo"] }, { labels: ["needs:chairman"] }, { body: bodyOf({ region: [".github/workflows/ci.yml"] }) }, { body: bodyOf({ acceptance: null }) }]) {
    const routed = await routeEngineer(rowOf(over), rigged.deps);
    assert.deepEqual([routed.route, routed.via], ["sonnet/high", "refused"], JSON.stringify(over));
  }
  assert.equal(rigged.calls(), 0);
  assert.equal((await routeEngineer(rowOf(), rigged.deps)).via, "jev", "the control: the unrefused row IS asked");
});

// --- the log ---

test("every route is a decision-log line, in the fallback, override, refused and provider cases, and the outcome lands beside it", async () => {
  const rigged = rig({ triage: JEV, switches: ON });
  const off = rig();
  await routeEngineer(rowOf({ number: 1 }), rigged.deps);
  await routeEngineer(rowOf({ number: 2, labels: ["tier:haiku"] }), rigged.deps);
  await routeEngineer(rowOf({ number: 3, labels: ["lane:ceo"] }), rigged.deps);
  await routeEngineer(rowOf({ number: 4 }), off.deps);
  const routes = (lines: { id?: string; outcome?: string }[]) => lines.filter(isOutcomeLine).map((entry) => [entry.id, entry.outcome]);
  assert.deepEqual(routes(rigged.log()), [
    ["row-1", "route haiku/high window 130k via jev (the provider's probabilities: P(mechanical=yes)=0.975, P(subsystems=yes)=0.025, P(debugging=yes)=0.025, P(score<=3)=0.980) [fallback would be sonnet/medium]"],
    ["row-2", "route haiku/high window 130k via override (tier:haiku)"],
    ["row-3", "route sonnet/high window 200k via refused (the row carries lane:ceo)"]]);
  assert.deepEqual(routes(off.log()), [["row-4", "route sonnet/medium window 200k via fallback (no triage provider is declared)"]]);
  // A route the provider did not decide carries WHY on its outcome line: a refused row says what refused it, a fallback says why the provider did not decide.
  const reasons = (lines: { outcome?: string; reason?: string }[]) => lines.filter(isOutcomeLine).map((entry) => entry.reason);
  assert.deepEqual(reasons(rigged.log()), [undefined, undefined, "the row carries lane:ceo"]);
  assert.deepEqual(reasons(off.log()), ["no triage provider is declared"]);
  assert.ok(rigged.log().some((entry) => entry.use === "model-routing" && entry.answers !== undefined), "the provider's own line (the answers) is there too");
  recordRouteOutcome(1, "merged-first-pass", rigged.deps);
  assert.deepEqual(routes(rigged.log()).at(-1), ["row-1", "merged-first-pass"]);
});

// --- the wake wiring ---

test("routesForStarts: resolves the first ROUTE_AHEAD start orders by row, skips an order that is not a start and a row that cannot be read", async () => {
  const orders = [4, 5, 6, 7, 8].map((n) => ({ causeKey: `engineers/ready-row-unclaimed/${n}` }));
  const read: number[] = [];
  const readRow = (row: number) => { read.push(row); if (row === 5) throw new Error("gh down"); return { labels: ["ready"], body: bodyOf(), title: `row ${row}` }; };
  const dir = tmpDir("engineer-route-wake-");
  const routes = await routesForStarts([{ causeKey: "ceo/org-health/x" }, ...orders], { host: withTriage(), ledgerPath: join(dir, "wake-ledger"), readRow, projectDir: dir });
  assert.deepEqual(read, orders.slice(0, ROUTE_AHEAD).map((o) => Number(o.causeKey.split("/")[2])));
  assert.deepEqual([...routes.keys()], [4, 6], "row 5 could not be read, so it is absent and tierOfRow does what it did");
  assert.equal(routes.get(4)?.route, "sonnet/medium");
});

test("a11ign/agent-org#756: another tracker's start order is routed too -- read from THAT tracker, filed under its keyed ref, logged as row-<key>-<n>", async () => {
  const dir = tmpDir("engineer-route-keyed-");
  const reads: [number, string | undefined][] = [];
  const readRow = (row: number, key?: string) => { reads.push([row, key]); return { labels: ["ready"], body: bodyOf(), title: `row ${row}` }; };
  const routes = await routesForStarts([{ causeKey: "engineers/ready-row-unclaimed/agent-org#756" }], { host: withTriage(), ledgerPath: join(dir, "wake-ledger"), readRow, projectDir: dir });
  assert.deepEqual(reads, [[756, "agent-org"]]);
  assert.deepEqual([...routes.keys()], ["agent-org#756"]);
  assert.equal(routes.get("agent-org#756")?.route, "sonnet/medium");
  assert.deepEqual(routedIdsOf(dir), ["row-agent-org-756 route sonnet/medium"]);
});

test("a11ign/agent-org#756: an a11ign row and an atomaut row of the SAME number are two routes and two ledger ids, and neither takes the other's", async () => {
  const dir = tmpDir("engineer-route-collision-");
  const readRow = (row: number, key?: string) => ({ labels: ["ready"], body: key === "agent-org" ? WIDE_BODY : bodyOf(), title: `${key ?? "a11ign"} row ${row}` });
  const orders = [{ causeKey: "engineers/ready-row-unclaimed/659" }, { causeKey: "engineers/ready-row-unclaimed/agent-org#659" }];
  const routes = await routesForStarts(orders, { host: withTriage(), ledgerPath: join(dir, "wake-ledger"), readRow, projectDir: dir });
  assert.deepEqual([...routes.keys()], [659, "agent-org#659"]);
  assert.equal(routes.get(659)?.route, "sonnet/medium", "the first tracker's row keeps its own route");
  assert.equal(routes.get("agent-org#659")?.route, "sonnet/high", "the keyed row took ITS body's route, not the first tracker's");
  assert.deepEqual(routedIdsOf(dir).sort(), ["row-659 route sonnet/medium", "row-agent-org-659 route sonnet/high"]);

  const claimed = (key?: string) => ({ row: 659, ...(key === undefined ? {} : { key }), branch: "b", worktree: "w", launchDir: "l" });
  const claimer = spawnClaimer({ routes, readRow: () => ({ labels: ["ready"], body: bodyOf() }) });
  assert.equal(claimer.tier?.(claimed("agent-org")), null, "Sonnet/high is the ordinary profile, and it is not the first tracker's Sonnet/medium");
  assert.equal(claimer.tier?.(claimed())?.effort, "medium");
});

test("a11ign/agent-org#756: a keyed row that cannot be read is absent and takes the ordinary profile; one with no route is not read for the first tracker's label", async () => {
  const dir = tmpDir("engineer-route-keyed-absent-");
  const readRow = (row: number, key?: string) => { if (key === "agent-org") throw new Error("gh down"); return { labels: ["ready"], body: bodyOf(), title: `row ${row}` }; };
  const orders = [{ causeKey: "engineers/ready-row-unclaimed/agent-org#756" }, { causeKey: "engineers/ready-row-unclaimed/8" }];
  const routes = await routesForStarts(orders, { host: withTriage(), ledgerPath: join(dir, "wake-ledger"), readRow, projectDir: dir });
  assert.deepEqual([...routes.keys()], [8], "the keyed row is absent, the other is routed");

  const switchPath = join(dir, "on.json");
  writeFileSync(switchPath, '{ "enabled": true }');
  const claimer = spawnClaimer({ routes, switchPath, readRow: () => ({ labels: ["ready", "tier:haiku"], body: bodyOf() }) });
  assert.equal(claimer.tier?.({ row: 756, key: "agent-org", branch: "b", worktree: "w", launchDir: "l" }), null);
  assert.equal(claimer.tier?.({ row: 756, branch: "b", worktree: "w", launchDir: "l" })?.model, HAIKU_MODEL_ID, "the control: the first tracker's row 756 still reads its own label");
});

test("spawnClaimer.tier: a routed row gets its route's profile; a row with no route takes the label-only path it always did", () => {
  const dir = tmpDir("engineer-route-claimer-");
  const switchPath = join(dir, "on.json");
  writeFileSync(switchPath, '{ "enabled": true }');
  const claimed = (row: number) => ({ row, branch: "b", worktree: "w", launchDir: "l" });
  const medium = { route: "sonnet/medium", via: "fallback", why: "x", profile: { kind: "claude", model: "sonnet", effort: "medium", why: "x", autocompactWindow: AUTOCOMPACT_WINDOW_TOKENS } } as const;
  const claimer = spawnClaimer({ routes: new Map([[10, medium]]), switchPath, readRow: () => ({ labels: ["ready", "tier:haiku"], body: bodyOf() }) });
  assert.equal(claimer.tier?.(claimed(10))?.effort, "medium");
  assert.equal(claimer.tier?.(claimed(11))?.model, HAIKU_MODEL_ID, "the control: with no route the label still decides");
  assert.equal(spawnClaimer({ routes: new Map(), switchPath, readRow: () => ({ labels: ["ready"], body: bodyOf() }) }).tier?.(claimed(12)), null);
});

// --- every fallback says why, on a line of the decision log ---

// --- #4764: the guard against paying more than the fallback ---

// --- #4764 change 3 and #4752: the criteria are STRUCTURE, with examples from rows whose outcome is known ---

// --- #4738: the window the route sets ---

// --- the route as ONE choice (#4904) ---

// --- Haiku by default, Sonnet on evidence (a11ign#5110) ---

