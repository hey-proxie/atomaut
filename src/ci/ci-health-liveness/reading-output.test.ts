/** The printed line and the gate's offer. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { COMMENT, DISPATCH_RUN, read,SCHEDULE_RUN, SLOT_AT } from "../ci-health-liveness.test.support.ts";
import { ciHealthOrders, readingLine } from "./reading-output.ts";

test("the gate's offer: SILENT and NO COMMENT each order product-manager once, keyed on slot and verdict", () => {
  const silent = ciHealthOrders(read({ runs: [DISPATCH_RUN] }));
  const noComment = ciHealthOrders(read({ runs: [SCHEDULE_RUN] }));
  assert.equal(silent.length, 1);
  assert.equal(noComment.length, 1);
  assert.equal(silent[0].session, "product-manager");
  assert.equal(silent[0].causeKey, `product-manager/ci-health-missing/${SLOT_AT}/silent`);
  assert.equal(noComment[0].causeKey, `product-manager/ci-health-missing/${SLOT_AT}/no-comment`);
  assert.deepEqual(ciHealthOrders(read({ runs: [DISPATCH_RUN] })), silent);
  assert.match(silent[0].prompt, /the `schedule` run is missing \(SILENT\)/);
  assert.match(noComment[0].prompt, /the comment on the report issue is missing \(NO COMMENT\)/);
});

test("no order for PRESENT, NOT YET or CANNOT TELL", () => {
  assert.deepEqual(ciHealthOrders(read({ runs: [SCHEDULE_RUN], comments: [COMMENT] })), []);
  const afterTheWeek = new Date("2026-10-05T12:42:00Z");
  assert.deepEqual(ciHealthOrders(read({ now: afterTheWeek })), []);
  assert.deepEqual(ciHealthOrders(read({ runs: null })), []);
});

test("the line the gate prints for a SILENT week", () => {
  const line = readingLine(read({ runs: [DISPATCH_RUN] }));
  assert.equal(line, "ci-health liveness: SILENT -- slot 2026-10-05T06:43:00.000Z: no `schedule` run of the 2026-10-05T06:43:00.000Z slot, 6 h grace over (workflow state: active)");
});
