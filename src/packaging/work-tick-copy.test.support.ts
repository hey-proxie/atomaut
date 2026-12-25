/** Test support: what the two end-to-end files that run a copied `work-tick.ts` share. */
import assert from "node:assert/strict";

const QUIET_SIDES = [
  ["versionLine: toolVersionLine,", 'versionLine: () => "atomaut (at no release tag: copied)",'],
  ["seats: () => startAbsentSeats(),", "seats: () => [],"],
  ["chairmanPath: () => checkChairmanPath(),", "chairmanPath: () => [],"],
  ["snapshot: () => refreshSnapshotOrSay(),", 'snapshot: () => "SNAPSHOT OFF: copied",'],
  ["agents: () => readAgents(),", "agents: () => null,"],
];

/**
 * The steps before and beside the gate that start programs of their own and that no case here reads: each is made to say nothing in the COPY, so that a tick starts
 * its gate and its wake and no more. Each replacement is asserted, so a renamed hand fails here and does not quietly start them again.
 * @param tick the source of `work-tick.ts`
 */
export function withQuietSides(tick: string): string {
  let source = tick;
  for (const [real, quiet] of QUIET_SIDES) {
    assert.ok(source.includes(real!), `the hand is where this test expects it: ${real}`);
    source = source.replace(real!, () => quiet!);
  }
  return source;
}
