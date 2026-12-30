/** Tests of `reading.ts`. */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { ListOptions,OpenPr } from "../approved-unqueued.types.ts";
import { ago,NOW, pr } from "./approved-unqueued.test.support.ts";
import { isFailingCheck,listingOf } from "./reading.ts";

const list = (candidate: OpenPr, { armed = false }: ListOptions = {}) => listingOf({ pr: candidate, approvedAt: Date.parse(candidate.reviews?.[0].submittedAt as string), armed, now: NOW });

test("an approved, unarmed, undrafted pull request older than 15 minutes is listed with reason `not armed`", () => {
  const row = list(pr());
  assert.equal(row?.reason, "not armed");
  assert.equal(row?.waitingMinutes, 16);
});

test("one inside 15 minutes is not listed, and exactly 15 is not; one minute more is", () => {
  assert.equal(list(pr({}, 14)), null);
  assert.equal(list(pr({}, 15)), null);
  assert.equal(list(pr({}, 15.5))?.reason, "not armed");
});

test("a held one is listed with reason `hold` naming its holder", () => {
  const row = list(pr({ labels: [{ name: "hold:worker-4970" }, { name: "session:worker-1" }] }));
  assert.equal(row?.reason, "hold");
  assert.deepEqual(row?.holders, ["worker-4970"]);
});

test("a draft is listed with reason `draft`, and a hold on it does not change that", () => {
  assert.equal(list(pr({ isDraft: true }))?.reason, "draft");
  assert.equal(list(pr({ isDraft: true, labels: ["hold:worker-1"] }))?.reason, "draft");
});

test("a failing check is `failing check`; a superseded failed run, a pending one and a green one are `not armed`", () => {
  const red = { name: "gate", status: "COMPLETED", conclusion: "FAILURE", completedAt: ago(10) };
  assert.equal(list(pr({ statusCheckRollup: [red] }))?.reason, "failing check");
  const superseded = pr({ statusCheckRollup: [{ ...red, completedAt: ago(30) }, { name: "gate", status: "COMPLETED", conclusion: "SUCCESS", completedAt: ago(5) }] });
  assert.equal(list(superseded)?.reason, "not armed");
  const holdsOwn = { name: "deliberateRefusals", status: "COMPLETED", conclusion: "FAILURE", completedAt: ago(10) };
  assert.equal(isFailingCheck({ statusCheckRollup: [holdsOwn] }), true);
  assert.equal(isFailingCheck({ labels: [{ name: "hold:worker-1" }], statusCheckRollup: [holdsOwn] }), false);
  assert.equal(isFailingCheck({ statusCheckRollup: [{ ...red, conclusion: "SUCCESS" }] }), false);
});

test("an armed one is not listed; the same pull request unarmed is", () => {
  assert.equal(list(pr(), { armed: true }), null);
  assert.equal(list(pr(), { armed: false })?.reason, "not armed");
});
