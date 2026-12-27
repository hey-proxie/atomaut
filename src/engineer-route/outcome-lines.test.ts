import assert from "node:assert/strict";
import { test } from "node:test";
import { recordRouteOutcome, routeEngineer, type RouteRow } from "../routes/engineer-route-program.ts";
import { spawnClaimer } from "../wake/release-line-and-seats/claim-spawner.ts";
import { JEV, ON, bodyOf, isOutcomeLine, outcomeOf, reply, rig, rowOf, withoutProbabilities } from "./engineer-route-fixture.ts";
import type { FallsBackCase, OutcomeLine, ReasonLine, StderrAction } from "./outcome-lines.types.ts";

const routes = (lines: OutcomeLine[]) => lines.filter(isOutcomeLine).map((entry) => [entry.id, entry.outcome]);
const reasons = (lines: ReasonLine[]) => lines.filter(isOutcomeLine).map((entry) => entry.reason);

test("every route is a decision-log line, in the fallback, override, refused and provider cases, and the outcome lands beside it", async () => {
  const rigged = rig({ triage: JEV, switches: ON });
  const off = rig();
  await routeEngineer(rowOf({ number: 1 }), rigged.deps);
  await routeEngineer(rowOf({ number: 2, labels: ["tier:haiku"] }), rigged.deps);
  await routeEngineer(rowOf({ number: 3, labels: ["lane:ceo"] }), rigged.deps);
  await routeEngineer(rowOf({ number: 4 }), off.deps);
  assert.deepEqual(routes(rigged.log()), [
    ["row-1", "route haiku/high window 130k via jev (the provider's probabilities: P(mechanical=yes)=0.975, P(subsystems=yes)=0.025, P(debugging=yes)=0.025, P(score<=3)=0.980) [fallback would be sonnet/medium]"],
    ["row-2", "route haiku/high window 130k via override (tier:haiku)"],
    ["row-3", "route sonnet/high window 200k via refused (the row carries lane:ceo)"]]);
  assert.deepEqual(routes(off.log()), [["row-4", "route sonnet/medium window 200k via fallback (no triage provider is declared)"]]);
  assert.deepEqual(reasons(rigged.log()), [undefined, undefined, "the row carries lane:ceo"]);
  assert.deepEqual(reasons(off.log()), ["no triage provider is declared"]);
  assert.ok(rigged.log().some((entry) => entry.use === "model-routing" && entry.answers !== undefined), "the provider's own line (the answers) is there too");
  recordRouteOutcome(1, "merged-first-pass", rigged.deps);
  assert.deepEqual(routes(rigged.log()).at(-1), ["row-1", "merged-first-pass"]);
});

test("the outcome line reads `route <route> via <via> (<why>)`, and what <why> says is the reason for each via: jev, fallback, refused, override", async () => {
  const given = rig({ triage: JEV, switches: ON });
  const viaJev = await routeEngineer(rowOf(), given.deps);
  assert.equal(viaJev.via, "jev");
  assert.equal(outcomeOf(given), "route haiku/high window 130k via jev (the provider's probabilities: P(mechanical=yes)=0.975, P(subsystems=yes)=0.025, P(debugging=yes)=0.025, P(score<=3)=0.980) [fallback would be sonnet/medium]");
  const held = rig({ triage: JEV, switches: ON, body: withoutProbabilities(reply({}), "mechanical") });
  const heldRouted = await routeEngineer(rowOf(), held.deps);
  assert.equal(heldRouted.route, "haiku/high");
  assert.match(outcomeOf(held), /^route haiku\/high window 130k via jev \(the provider's probabilities: P\(mechanical=yes\)=not given \(the answer carried no readable probabilities\), P\(subsystems=yes\)=0\.025, .*\) \[fallback would be sonnet\/medium\]$/);
  const failed = rig({ triage: JEV, switches: ON });
  failed.deps.fetch = (async () => ({ ok: false, status: 422, json: async () => ({}) })) as unknown as typeof fetch;
  const fell = await routeEngineer(rowOf(), failed.deps);
  assert.deepEqual([fell.route, fell.via], ["sonnet/medium", "fallback"]);
  assert.equal(outcomeOf(failed), "route sonnet/medium window 200k via fallback (the API answered HTTP 422)");
  const refused = rig({ triage: JEV, switches: ON });
  await routeEngineer(rowOf({ body: bodyOf({ acceptance: "" }) }), refused.deps);
  assert.equal(outcomeOf(refused), "route sonnet/high window 200k via refused (it has no Acceptance command)");
  const label = rig({ triage: JEV, switches: ON });
  await routeEngineer(rowOf({ labels: ["tier:haiku"] }), label.deps);
  assert.equal(outcomeOf(label), "route haiku/high window 130k via override (tier:haiku)");
  const barred = rig({ triage: JEV, switches: ON });
  await routeEngineer(rowOf({ labels: ["tier:haiku", "lane:ceo"] }), barred.deps);
  assert.match(outcomeOf(barred), /^route sonnet\/high window 200k via override \(tier:haiku was refused: .*lane:ceo/);
});

const redirectStderr = (written: string[]) => {
  const write = process.stderr.write.bind(process.stderr);
  process.stderr.write = ((chunk: string | Uint8Array) => {
    written.push(String(chunk));
    return true;
  }) as typeof process.stderr.write;
  return write;
};

const withStderrCaptured = (written: string[], action: StderrAction) => {
  const write = redirectStderr(written);
  try {
    action();
  } finally {
    process.stderr.write = write;
  }
};

test("a route the provider did not decide: the work tick's journal line prints the same text the outcome line does", async () => {
  const rigged = rig({ triage: JEV });
  const routed = await routeEngineer(rowOf({ number: 10 }), rigged.deps);
  const written: string[] = [];
  withStderrCaptured(written, () => {
    spawnClaimer({ routes: new Map([[10, routed]]), switchPath: undefined, readRow: () => ({ labels: ["ready"], body: bodyOf() }) }).tier?.({ row: 10, branch: "b", worktree: "w", launchDir: "l" });
  });
  assert.deepEqual(written, [`wake: #10 routed sonnet/medium via fallback (the use is switched off).\n`]);
  assert.equal(outcomeOf(rigged), "route sonnet/medium window 200k via fallback (the use is switched off)");
});

const assertFallsBack = async ({ label, rigged, row, reason }: FallsBackCase) => {
  const routed = await routeEngineer(row, rigged.deps);
  const outcome = rigged.log().findLast(isOutcomeLine);
  assert.equal(routed.via, "fallback", label);
  assert.equal(routed.reason, reason, label);
  assert.equal(outcome.reason, reason, `${label}: the outcome line carries it`);
  assert.equal(routed.why, reason, `${label}: the journal's why is the same text`);
  assert.equal(outcome.outcome, `route ${routed.route} window ${label === "a state too large" ? "400k (the Region names files=12 repositories=1)" : "200k"} via fallback (${reason})`, `${label}: and so is the outcome line a person reads`);
  assert.doesNotMatch(outcome.outcome, /a small row/, `${label}: the reason is the failure's, not the fallback rule's gloss`);
};

test("every way the provider does not decide a route puts its reason on the outcome line and in the journal's `why`: switch off, no provider, HTTP 422, a timeout, a state too large, a malformed answer", async () => {
  const wide = rowOf({ title: "€".repeat(200), body: bodyOf({ region: Array.from({ length: 12 }, () => "€".repeat(120)), acceptance: "€".repeat(600), doneWhen: Array.from({ length: 8 }, () => "€".repeat(200)) }) });
  const cases: [string, ReturnType<typeof rig>, RouteRow, string][] = [
    ["switch off", rig({ triage: JEV }), rowOf(), "the use is switched off"],
    ["no provider", rig({ switches: ON }), rowOf(), "no triage provider is declared"],
    ["HTTP 422", rig({ triage: JEV, switches: ON, fetch: async () => ({ ok: false, status: 422, json: async () => ({}) }) }), rowOf(), "the API answered HTTP 422"],
    ["a timeout", rig({ triage: JEV, switches: ON, fetch: () => new Promise(() => {}) }), rowOf(), "the API timed out"],
    ["a state too large", rig({ triage: JEV, switches: ON }), wide, "the state is too large to send"],
    ["a malformed answer", rig({ triage: JEV, switches: ON, body: { answers: {} } }), rowOf(), "the API's answer was not a choice with a confidence"],
  ];
  for (const [label, rigged, row, reason] of cases) {
    await assertFallsBack({ label, rigged, row, reason });
  }
  assert.equal(cases[4][1].calls(), 0, "the state over the cap was never sent: the outcome line is the only line that can say why");
});
