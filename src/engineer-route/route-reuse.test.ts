import assert from "node:assert/strict";
import { test } from "node:test";
import { routeEngineer } from "../routes/engineer-route-program.ts";
import { ABSENT_ROUTING, type RoutingDeclaration } from "../project/project-config.ts";
import { confidenceReading } from "../decisions/provider-confidence-program.ts";
import { CHOICE, JEV, ON, at, bodyOf, outcomeOf, rig, routeReply, rowOf } from "./engineer-route-fixture.ts";

const DAY_MS = 86_400_000;

const assertSecondStartReused = async (routing: RoutingDeclaration) => {
  const rigged = rig({ triage: JEV, switches: ON, body: routeReply(at("sonnet/high", 0.9)) });
  const first = await routeEngineer(rowOf(), { ...rigged.deps, routing });
  const before = confidenceReading(rigged.log(), { now: 1_000, windowMs: DAY_MS });
  const second = await routeEngineer(rowOf(), { ...rigged.deps, routing });
  assert.equal(rigged.calls(), 1, `${routing.question}: the first start asked, the second did not`);
  assert.deepEqual(second, first, `${routing.question}: the reused route is the logged one`);
  assert.equal(outcomeOf(rigged), "route reused", routing.question);
  assert.deepEqual(confidenceReading(rigged.log(), { now: 1_000, windowMs: DAY_MS }), before, `${routing.question}: the reused line counts for nothing`);
};

test("#4990: a second start of the same unchanged row asks the provider zero times, runs the first start's route, and logs `route reused` that the confidence reading does not count", async () => {
  for (const routing of [ABSENT_ROUTING, CHOICE]) {
    await assertSecondStartReused(routing);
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
