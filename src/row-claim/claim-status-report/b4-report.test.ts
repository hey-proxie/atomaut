/** Tests of `b4-report.ts`. */
import assert from "node:assert/strict";
import { afterEach,test } from "node:test";

import { claimed3423,MILESTONES_REGION, TRACKER } from "../../packaging/region-overlap/claimed-region-overlap.test.support.ts";
import type { ClaimedReader } from "../../packaging/region-overlap/claimed-region-overlap.types.ts";
import { forgetActivation } from "../../plugins/active.ts";

const { reportB4 } = await import("../../row-claim-program.ts");

afterEach(() => forgetActivation());

/**
 * What `reportB4` prints for the claimed rows it is given, as one text.
 * @param claimed the rows already claimed, as `reportB4` reads them
 */
const say = (claimed: ClaimedReader) => {
  const out: string[] = [];
  reportB4(3414, { write: (t: string) => { out.push(t); }, mine: () => MILESTONES_REGION, others: () => [], claimed, repo: TRACKER });
  return out.join("");
};

test("(7) `check` says the same: refused, could-not-ask, or clear -- never silence", () => {
  assert.match(say(() => [claimed3423]), /B4 REFUSES THIS CLAIM: overlaps the Region of #3423/);
  assert.match(say(() => null), /COULD NOT BE ASKED which rows are already claimed.*refuses on it/);
  assert.match(say(() => []), /no row already claimed holds any file/);
});
