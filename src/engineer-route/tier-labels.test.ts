import assert from "node:assert/strict";
import { test } from "node:test";
import { routeEngineer, type RouteRow } from "../routes/engineer-route-program.ts";
import { HAIKU_MODEL_ID } from "../worker-profile.ts";
import { JEV, ON, bodyOf, reply, rig, rowOf } from "./engineer-route-fixture.ts";

test("`tier:haiku` decides before the provider is asked, and the provider's contrary answer does not move it", async () => {
  const rigged = rig({ triage: JEV, switches: ON, body: reply({ debugging: "yes" }) });
  const labelled = await routeEngineer(rowOf({ labels: ["ready", "tier:haiku"] }), rigged.deps);
  assert.deepEqual([labelled.route, labelled.via, labelled.profile?.model], ["haiku/high", "override", HAIKU_MODEL_ID]);
  assert.equal(rigged.calls(), 0);
  const unlabelled = await routeEngineer(rowOf(), rigged.deps);
  assert.equal(unlabelled.route, "sonnet/high", "the control: the same row unlabelled is routed by the (contrary) answers");
  assert.equal(rigged.calls(), 1);
});

test("`tier:haiku` keeps its refusals: lane:ceo, needs:chairman, a workflows Region and no command each give the ordinary profile, and the provider is not asked", async () => {
  const refused: Partial<RouteRow>[] = [
    { labels: ["tier:haiku", "lane:ceo"] }, { labels: ["tier:haiku", "needs:chairman"] },
    { labels: ["tier:haiku"], body: bodyOf({ region: [".github/workflows/ci.yml"] }) }, { labels: ["tier:haiku"], body: bodyOf({ acceptance: "" }) },
  ];
  const rigged = rig({ triage: JEV, switches: ON });
  for (const over of refused) {
    const routed = await routeEngineer(rowOf(over), rigged.deps);
    assert.deepEqual([routed.route, routed.via, routed.profile], ["sonnet/high", "override", null], JSON.stringify(over));
  }
  assert.equal(rigged.calls(), 0);
  const control = await routeEngineer(rowOf({ labels: ["tier:haiku"] }), rigged.deps);
  assert.equal(control.route, "haiku/high", "the control: none of the four is the same row");
});

test("a row nothing may lower is never asked: lane:ceo, needs:chairman, a workflows Region, no command Acceptance, and not even the fallback's Sonnet/medium", async () => {
  const rigged = rig({ triage: JEV, switches: ON });
  for (const over of [{ labels: ["lane:ceo"] }, { labels: ["needs:chairman"] }, { body: bodyOf({ region: [".github/workflows/ci.yml"] }) }, { body: bodyOf({ acceptance: "" }) }]) {
    const routed = await routeEngineer(rowOf(over), rigged.deps);
    assert.deepEqual([routed.route, routed.via], ["sonnet/high", "refused"], JSON.stringify(over));
  }
  assert.equal(rigged.calls(), 0);
  const unrefused = await routeEngineer(rowOf(), rigged.deps);
  assert.equal(unrefused.via, "jev", "the control: the unrefused row IS asked");
});
