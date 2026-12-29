/** The closing pull request's read and parse. */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { forgetActivation } from "../../plugins/active.ts";
import { ARM_LABELS_FROM } from "./attribution.ts";
import { closingPrFromResponse, fetchClosingPullRequest } from "./closing-pull-request.ts";
import { fakeProvenance,FIRST_CLOSED } from "./fixtures.test.support.ts";

afterEach(() => forgetActivation());

test("#848: a closing-PR response that cannot be parsed THROWS rather than reading as 'nothing closed it'", () => {
  assert.throws(() => closingPrFromResponse("not json", 887), /was not JSON/);
  assert.throws(() => closingPrFromResponse(JSON.stringify({ data: {} }), 887), /had no timeline/);
  assert.equal(closingPrFromResponse(JSON.stringify(
    { data: { repository: { issue: { timelineItems: { nodes: [{ closer: null }] } } } } }, null, 0), 853),
  null, "a hand close has no closer, and that is a fact rather than a failure");
});

/** The response of the timeline read, whose one closing pull request was created at `createdAt`. */
const closer = (createdAt: unknown) => JSON.stringify({ data: { repository: { issue: { timelineItems: { nodes: [
  { closer: { number: 913, headRefName: "agent/unclaimed-912", merged: true, createdAt, labels: { nodes: [] } } },
] } } } } });

test("#848: a closing PR with no createdAt THROWS -- read as the earlier side of #839 it would leave the finding", () => {
  for (const createdAt of [undefined, null, "", 20_260_910]) {
    assert.throws(() => closingPrFromResponse(closer(createdAt), 912), /no createdAt/, `createdAt ${String(createdAt)}`);
  }
  assert.equal(closingPrFromResponse(closer(ARM_LABELS_FROM), 912)?.createdAt, ARM_LABELS_FROM);
});

test("the pull request that closed a row is read through the code host: its branch, merge, opening time and session labels", () => {
  const world = fakeProvenance({ closed: FIRST_CLOSED });
  world.misc.closingPulls.set(1, { number: 887, headRefName: "agent/row-1", merged: true, createdAt: ARM_LABELS_FROM, labels: ["session:worker-judge", "was-ready"] });
  assert.deepEqual(fetchClosingPullRequest(1), { number: 887, headRefName: "agent/row-1", merged: true, createdAt: ARM_LABELS_FROM, sessionLabels: ["session:worker-judge"] });
});

test("a row no pull request closed reads as `null` -- and a read that was refused THROWS, never `null` (that would report the row undeclared)", () => {
  const world = fakeProvenance({ closed: FIRST_CLOSED });
  assert.equal(fetchClosingPullRequest(1), null, "the twin of the refusal below: the read worked and found no pull request");
  world.failures.set("closingTimelineTextOf", new Error("HTTP 502"));
  assert.throws(() => fetchClosingPullRequest(1), /could not read #1's closing pull request -- refusing to report it as undeclared on a failed read\. HTTP 502/);
});
