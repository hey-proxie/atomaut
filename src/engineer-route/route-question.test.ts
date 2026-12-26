import assert from "node:assert/strict";
import { test } from "node:test";
import type { Answer } from "../decisions/decision-provider.types.ts";
import { routeCostReading, routeEngineer, acceptPick, pickedOf, ROUTE_DATA, routeQuestion, type Route, type RouteRow } from "../routes/engineer-route-program.ts";
import { ABSENT_ROUTING, type RoutingDeclaration } from "../project/project-config.ts";
import { HAIKU_MODEL_ID } from "../worker-profile.ts";
import { CHOICE, JEV, ON, at, bodyOf, choice, outcomeOf, reply, rig, routeReply, rowOf } from "./engineer-route-fixture.ts";
import type { ChooseOptions, CriteriaOf, LoggedId, LoggedUse, RecordedQuestions, RouteQuestionRequest, SentRouteOption, SentRouteQuestion } from "./route-question.types.ts";
import type { RequestQuestions } from "./provider-answers.types.ts";

/** A row whose fallback is Sonnet/high: a fourth file is not small. The row with `rowOf()` has a fallback of Sonnet/medium. */
const FOUR_FILES = (): RouteRow => rowOf({ body: bodyOf({ region: ["a.ts", "b.ts", "c.ts", "d.ts"] }) });

test("#4904 DONE-WHEN 1: a Haiku/high pick at P=0.55 routes Haiku over a Sonnet/medium fallback, and at 0.45 it does not -- the cheaper threshold is 0.5", async () => {
  const taken = await choose(rowOf(), routeReply(at("haiku/high", 0.55)));
  assert.deepEqual([taken.routed.route, taken.routed.via, taken.routed.profile?.model], ["haiku/high", "jev", HAIKU_MODEL_ID]);
  const under = await choose(rowOf(), routeReply(at("haiku/high", 0.45)));
  assert.deepEqual([under.routed.route, under.routed.via, under.picked?.because, under.picked?.pick, under.picked?.ran], ["sonnet/medium", "fallback", "low-confidence", "haiku/high", "sonnet/medium"]);
  assert.match(under.routed.reason!, /needs P >= 0\.5/);
});

test("#4904 DONE-WHEN 1: a Sonnet/high pick at P=0.6 over a Sonnet/medium fallback takes the fallback, and at 0.7 it is taken -- the dearer threshold is 0.7", async () => {
  const held = await choose(rowOf(), routeReply(at("sonnet/high", 0.6)));
  assert.deepEqual([held.routed.route, held.routed.via, held.picked?.because], ["sonnet/medium", "fallback", "low-confidence"]);
  const justUnder = await choose(rowOf(), routeReply(at("sonnet/high", 0.69)));
  assert.equal(justUnder.routed.route, "sonnet/medium", "the boundary: 0.69 is under it");
  const taken = await choose(rowOf(), routeReply(at("sonnet/high", 0.7)));
  assert.deepEqual([taken.routed.route, taken.routed.via, taken.picked?.because], ["sonnet/high", "jev", "jev"]);
  const fourFiles = await choose(FOUR_FILES(), routeReply(at("sonnet/medium", 0.5)));
  assert.equal(fourFiles.routed.route, "sonnet/medium");
});

test("#4904 the thresholds are config values: a declaration's 0.8 for dearer and 0.3 for cheaper moves where each pick stands", async () => {
  const routing = { ...CHOICE, cheaperMinP: 0.3, dearerMinP: 0.8 };
  const cheaperBar = await choose(rowOf(), routeReply(at("haiku/high", 0.45)), { routing });
  assert.equal(cheaperBar.routed.route, "haiku/high");
  const underDearBar = await choose(rowOf(), routeReply(at("sonnet/high", 0.75)), { routing });
  assert.equal(underDearBar.routed.route, "sonnet/medium");
  const atDearBar = await choose(rowOf(), routeReply(at("sonnet/high", 0.8)), { routing });
  assert.equal(atDearBar.routed.route, "sonnet/high");
});

test("#4904 DONE-WHEN 1: an off-list answer is the fallback with the reason invalid-option -- a route nobody configured, and a configured one this project left out", async () => {
  const off = await choose(rowOf(), { answers: { ...reply({}).answers, route: { type: "choice", choice: "opus/max", confidence: 0.99, probabilities: { "opus/max": 0.99 } } } });
  assert.deepEqual([off.routed.route, off.routed.via, off.picked?.because, off.picked?.pick], ["sonnet/medium", "fallback", "invalid-option", null]);
  const noHaiku = { ...CHOICE, routes: ["sonnet/medium", "sonnet/high"] as RoutingDeclaration["routes"] };
  const left = await choose(rowOf(), routeReply(at("haiku/high", 0.9)), { routing: noHaiku });
  assert.deepEqual([left.routed.route, left.picked?.because], ["sonnet/medium", "invalid-option"], "Haiku is not an option of this project's question");
  assert.deepEqual(Object.keys((left.rigged.sent[0] as RouteQuestionRequest).questions.route.criteria), ["sonnet/medium", "sonnet/high"]);
  const control = await choose(rowOf(), routeReply(at("haiku/high", 0.9)));
  assert.equal(control.routed.route, "haiku/high", "the control: the same reply under all three routes is taken");
});

const assertNoProviderFallback = async (routing: RoutingDeclaration) => {
  const off = rig();
  const routed = await routeEngineer(FOUR_FILES(), { ...off.deps, routing });
  assert.deepEqual([routed.route, routed.via, routed.profile], ["sonnet/high", "fallback", null], routing.question);
  assert.equal(off.calls(), 0);
  assert.equal(outcomeOf(off), "route sonnet/high window 200k via fallback (no triage provider is declared)" + (routing.question === "choice" ? " [pick none; ran sonnet/high; because fallback; P not given; 0ms]" : ""));
};

test("#4904 DONE-WHEN 1: no provider leaves the fallback unchanged, in either mode, and the provider is asked zero times", async () => {
  for (const routing of [CHOICE, ABSENT_ROUTING]) {
    await assertNoProviderFallback(routing);
  }
  const failed = rig({ triage: JEV, switches: ON, throws: true });
  const failedRouted = await routeEngineer(rowOf(), { ...failed.deps, routing: CHOICE });
  assert.equal(failedRouted.route, "sonnet/medium", "a failed call is the fallback, never Haiku");
});

test("#4904 DONE-WHEN 1: tier:sonnet-high beats Jev, tier:sonnet-medium too, and the provider is not asked; two labels give the dearer", async () => {
  const rigged = rig({ triage: JEV, switches: ON, body: routeReply(at("haiku/high", 0.95)) });
  const dependencies = { ...rigged.deps, routing: CHOICE };
  const high = await routeEngineer(rowOf({ labels: ["ready", "tier:sonnet-high"] }), dependencies);
  assert.deepEqual([high.route, high.via, high.profile], ["sonnet/high", "override", null]);
  await routeEngineer(FOUR_FILES(), { ...dependencies });
  const medium = await routeEngineer({ ...FOUR_FILES(), labels: ["tier:sonnet-medium"] }, dependencies);
  assert.deepEqual([medium.route, medium.via, medium.profile?.effort], ["sonnet/medium", "override", "medium"]);
  const both = await routeEngineer(rowOf({ labels: ["tier:haiku", "tier:sonnet-high"] }), dependencies);
  assert.equal(both.route, "sonnet/high");
  assert.equal(rigged.calls(), 1, "only the unlabelled FOUR_FILES row was asked");
  const haikuLabel = await routeEngineer(rowOf({ labels: ["tier:haiku"] }), dependencies);
  assert.equal(haikuLabel.route, "haiku/high", "tier:haiku is still every project's");
  const noHaiku = { ...CHOICE, routes: ["sonnet/medium", "sonnet/high"] as RoutingDeclaration["routes"] };
  const ignored = await routeEngineer(rowOf({ labels: ["tier:haiku"] }), { ...rigged.deps, routing: noHaiku });
  assert.notEqual(ignored.via, "override");
});

const assertLabelRefused = async (rigged: ReturnType<typeof rig>, label: string, over: Partial<RouteRow>) => {
  const row = rowOf({ ...over, labels: [...(over.labels ?? []), label] });
  const routed = await routeEngineer(row, { ...rigged.deps, routing: CHOICE });
  assert.deepEqual([routed.route, routed.via, routed.profile], ["sonnet/high", "override", null], `${label} ${JSON.stringify(over)}`);
  assert.match(routed.reason!, new RegExp(`^${label} was refused`));
};

test("#4904 DONE-WHEN 1: a refused row is not lowered by a label -- tier:sonnet-medium, tier:sonnet-high and tier:haiku each give Sonnet/high with the refusal, and the provider is not asked", async () => {
  const rigged = rig({ triage: JEV, switches: ON, body: routeReply(at("haiku/high", 0.95)) });
  const refused: Partial<RouteRow>[] = [{ labels: ["lane:ceo"] }, { labels: ["needs:chairman"] }, { body: bodyOf({ region: [".github/workflows/ci.yml"] }) }, { body: bodyOf({ acceptance: "" }) }];
  for (const label of ["tier:sonnet-medium", "tier:sonnet-high", "tier:haiku"]) {
    for (const over of refused) {
      await assertLabelRefused(rigged, label, over);
    }
  }
  assert.equal(rigged.calls(), 0);
});

const assertTraitsReproduce = async (body: unknown): Promise<Route> => {
  const absent = rig({ triage: JEV, switches: ON, body });
  const traits = rig({ triage: JEV, switches: ON, body });
  const absentRouted = await routeEngineer(rowOf(), { ...absent.deps, routing: ABSENT_ROUTING });
  const traitsRouted = await routeEngineer(rowOf(), { ...traits.deps, routing: { ...CHOICE, question: "traits" } });
  assert.deepEqual(traitsRouted, absentRouted);
  assert.equal(outcomeOf(traits), outcomeOf(absent));
  assert.ok(!outcomeOf(traits).includes("[pick"), "a traits line has no route bracket");
  assert.ok(!("route" in (traits.sent[0] as RequestQuestions).questions));
  return traitsRouted.route;
};

test("#4904 DONE-WHEN 1: `traits` mode reproduces today's routes -- the four decide, no route question is sent, and an absent block is the same", async () => {
  const bodies = [reply({}), reply({ mechanical: "no", subsystems: "no", score: 3 }), reply({ mechanical: "no", subsystems: "no", score: 3, low: "subsystems" }), reply({ mechanical: "no", subsystems: "yes", score: 3 }), reply({ debugging: "yes" })];
  const routes: Route[] = [];
  for (const body of bodies) {
    routes.push(await assertTraitsReproduce(body));
  }
  assert.deepEqual(routes, ["haiku/high", "haiku/high", "sonnet/medium", "sonnet/high", "sonnet/high"]);
  const noHaiku = { ...ABSENT_ROUTING, routes: ["sonnet/medium", "sonnet/high"] as RoutingDeclaration["routes"] };
  const noHaikuRouted = await routeEngineer(rowOf(), { ...rig({ triage: JEV, switches: ON }).deps, routing: noHaiku });
  assert.equal(noHaikuRouted.route, "sonnet/medium");
});

test("#4904 in `choice` mode the four are still ASKED and still LOGGED, and no longer decide: four clean answers do not hold a Sonnet/high pick, and four contrary ones do not hold a Haiku pick", async () => {
  const dear = await choose(rowOf(), routeReply(at("sonnet/high", 0.9)));
  assert.equal(dear.routed.route, "sonnet/high", "the four say Haiku and the route question says Sonnet/high");
  const cheap = await choose(rowOf(), routeReply(at("haiku/high", 0.9), { debugging: "yes", subsystems: "yes" }));
  assert.equal(cheap.routed.route, "haiku/high", "the four say Sonnet/high and the route question says Haiku");
  const sent = (cheap.rigged.sent[0] as RecordedQuestions).questions;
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
  const request = rigged.log().find((entry) => entry.answers !== undefined);
  assert.deepEqual(request.answers.route.probabilities, { "haiku/high": 0.4, "sonnet/medium": 0.25, "sonnet/high": 0.35 });
});

const choiceOutcomeOf = async (over: Partial<RouteRow>, body: unknown) => {
  const { rigged, picked } = await choose(rowOf(over), body);
  return { because: picked!.because, line: outcomeOf(rigged) };
};

async function choose(row: RouteRow, body: unknown, over: ChooseOptions = {}) {
  const rigged = rig({ triage: JEV, switches: ON, body, haikuSwitch: over.haikuSwitch, validates: over.validates });
  const routed = await routeEngineer(row, { ...rigged.deps, routing: over.routing ?? CHOICE });
  return { routed, rigged, picked: pickedOf(outcomeOf(rigged)) };
}

test("#4904 every reason is on the line: jev, low-confidence, invalid-option, override, refused and fallback; and the cost guard still reads the line", async () => {
  const cases: [Partial<RouteRow>, unknown][] = [
    [{}, routeReply(at("sonnet/medium", 0.9))], [{}, routeReply(at("sonnet/high", 0.55))],
    [{}, { answers: { ...reply({}).answers, route: choice("maybe") } }], [{ labels: ["tier:sonnet-high"] }, undefined],
    [{ labels: ["lane:ceo"] }, undefined],
  ];
  const decisions = [];
  for (const [over, body] of cases) {
    decisions.push(await choiceOutcomeOf(over, body ?? reply({})));
  }
  const reasons = decisions.map((decision) => decision.because);
  const outcomes = decisions.map((decision) => decision.line);
  const failed = rig({ triage: JEV, switches: ON, throws: true });
  await routeEngineer(rowOf(), { ...failed.deps, routing: CHOICE });
  reasons.push(pickedOf(outcomeOf(failed))!.because);
  assert.deepEqual(reasons, ["jev", "low-confidence", "invalid-option", "override", "refused", "fallback"]);
  const lines = Array.from({ length: 20 }, (_, i) => ({ use: "model-routing", id: `row-${i}`, at: i, outcome: outcomes[0].replace("route sonnet/medium", "route sonnet/high").replace("pick sonnet/medium", "pick sonnet/high") }));
  assert.deepEqual(routeCostReading(lines), { kind: "read", compared: 20, providerMean: 3, fallbackMean: 2, costlier: true });
});

const assertOptionWellFormed = (route: string, option: SentRouteOption) => {
  assert.ok(option.what.length > 0 && option.not_for.length > 0 && option.signals.length > 0, route);
  assert.ok(option.examples.length >= 2 && option.examples.length <= 3, `${route}: ${option.examples.length} examples`);
  assert.ok(option.examples.every((example) => /#\d+/.test(example)), `${route}: every example names a row of ours`);
};

test("#4904 the route question is POSTED valid: an option per configured route of `what`, `signals`, `not_for` and 2-3 examples, the cheapest-route instruction, and the API accepts the request", async () => {
  const { rigged, routed } = await choose(rowOf(), routeReply(at("haiku/high", 0.9)), { validates: true });
  assert.equal(routed.via, "jev", "the API's shape check passed, so the reply was read and not an HTTP 422 fallback");
  const question = (rigged.sent[0] as SentRouteQuestion).questions.route;
  assert.equal(question.type, "choice");
  assert.match(question.instructions, /cheapest route that finishes this row in one pass, with no move up to a stronger route/);
  assert.deepEqual(Object.keys(question.criteria), ["haiku/high", "sonnet/medium", "sonnet/high"]);
  for (const [route, option] of Object.entries(question.criteria)) {
    assertOptionWellFormed(route, option);
  }
  const own = { what: "w", signals: ["s"], notFor: "n", examples: ["#1 e", "#2 f"] };
  const custom = routeQuestion({ routes: ["sonnet/medium", "sonnet/high"], guidance: { "sonnet/high": own } }, "sonnet/medium");
  assert.deepEqual((custom as CriteriaOf).criteria["sonnet/high"], { what: "w", signals: ["s"], not_for: "n", examples: ["#1 e", "#2 f"] });
  assert.deepEqual((custom as CriteriaOf).criteria["sonnet/medium"], { what: ROUTE_DATA["sonnet/medium"].what, signals: ROUTE_DATA["sonnet/medium"].signals, not_for: ROUTE_DATA["sonnet/medium"].notFor, examples: ROUTE_DATA["sonnet/medium"].examples });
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
  const ids = [...new Set(keyed.rigged.log().filter((line: LoggedUse) => line.use === "model-routing").map((line: LoggedId) => line.id))];
  assert.deepEqual(ids, ["row-agent-org-4999"], "no line was filed under the first tracker's row-4999");
  assert.equal(keyed.routed.route, "haiku/high");
  const own = await choose(rowOf(), routeReply(at("haiku/high", 0.8)));
  assert.deepEqual([...new Set(own.rigged.log().filter((line: LoggedUse) => line.use === "model-routing").map((line: LoggedId) => line.id))], ["row-4999"]);
});
