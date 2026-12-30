/** Tests of `in-build.ts`. */
import assert from "node:assert/strict";
import { afterEach,test } from "node:test";

import { delivered } from "../../../packaging/row-claim-own-pr-health-rule/declared-delivery.test.support.ts";
import { inBuild } from "../../../packaging/row-claim-own-pr-health-rule/own-pr-health-fixture.ts";
import { forgetActivation } from "../../../plugins/active.ts";
import { isInBuild } from "./in-build.ts";

afterEach(() => forgetActivation());

test("#2026: isInBuild's delivery clause is load-bearing in both halves", () => {
  assert.equal(isInBuild({ ...inBuild, deliveringPr: delivered }), false);
  assert.equal(isInBuild({ ...inBuild, deliveringPr: { ...delivered, state: "MERGED" } }), false);
  assert.equal(isInBuild({ ...inBuild, deliveringPr: { ...delivered, state: "CLOSED" } }), true);
  assert.equal(isInBuild({ ...inBuild, deliveringPr: { ...delivered, proposesRegionPath: false } }), true);
  assert.equal(isInBuild({ ...inBuild, deliveringPr: undefined }), true,
    "and a row nobody declared a delivery for reads exactly as it did before this clause existed");
});

test("#989: isInBuild is the whole predicate, and each clause is load-bearing", () => {
  assert.equal(isInBuild(inBuild), true);
  assert.equal(isInBuild({ ...inBuild, closingPr: { state: "OPEN" } }), false);
  assert.equal(isInBuild({ ...inBuild, closingPr: { state: "MERGED" } }), false);
  assert.equal(isInBuild({ ...inBuild, closingPr: { state: "CLOSED" } }), true);
  assert.equal(isInBuild({ ...inBuild, declaresPaths: false }), false);
  assert.equal(isInBuild({ ...inBuild, subIssues: 1 }), false);
});
