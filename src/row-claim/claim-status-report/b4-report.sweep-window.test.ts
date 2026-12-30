/** Tests of `b4-report.ts`. */
import assert from "node:assert/strict";
import { afterEach,test } from "node:test";

import { forgetActivation } from "../../plugins/active.ts";
import { AGENT_ORG, ASKER, claimRecord, claimWorld, sweepPr,sweepRow, TRACKER } from "../../readings/sweep-window.test.support.ts";

const { readSweepWindows } = await import("../../readings/sweep-window/claimed-sweeps.ts");

const { reportB4 } = await import("../../row-claim-program.ts");

afterEach(() => forgetActivation());

/** Moved out of its test: it reads only the constants of this file. */
const readWindows = () => readSweepWindows({ repo: TRACKER, repos: [AGENT_ORG] });

/**
 * What the sweep report says to the asker, as one text, with the sweeps the report is given (none by default).
 * @param sweeps the sweep windows the report reads, or none
 */
const reportB4Text = (sweeps?: () => ReturnType<typeof readSweepWindows>) => {
  const out: string[] = [];
  reportB4(ASKER, { write: (t: string) => { out.push(t); }, mine: () => ["atomaut:src/b.ts"], others: () => [], claimed: () => [], repo: TRACKER, ...(sweeps !== undefined && { sweeps }) });
  return out.join("");
};

test("(1) `check` predicts the claim: the same refusal through `reportB4`, and it writes nothing", () => {
  const { written } = claimWorld({ sweeps: [sweepRow], comments: [claimRecord(90)], prs: [sweepPr(30)] });
  assert.match(reportB4Text(readWindows), /B4 REFUSES THIS CLAIM: overlaps the Region of #4389, a declared SWEEP/);
  assert.deepEqual(written.all, [], "check is read-only");
  assert.match(reportB4Text(() => null), /B4 REFUSES THIS CLAIM: .*INCONCLUSIVE/, "an unread sweep list is said, never silence");
  assert.match(reportB4Text(() => []), /no row already claimed holds any file/, "control: the same check with no sweep claimed is clear");
  assert.match(reportB4Text(), /no row already claimed holds any file/, "and a check that injects `claimed` reads no sweep of its own, so it never reaches the code host");
});
