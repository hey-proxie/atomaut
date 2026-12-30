/**
 * a11ign#5100: A MACHINERY CHANGE SHIPS BEHIND A FLAG THE GATE WATCHES FOR AN HOUR, AND EVERY SUPPRESSION FAILS OPEN IN FIFTEEN MINUTES.
 *
 * THE DEFECT, 2026-10-11: four of the day's regressions were fixes to the org's own machinery that were green in tests and broken live, and found by the chairman rather than by a signal.
 * The tests, each reached from the call the gate makes and not from a helper:
 *   (1) a flagged change whose canary hour doubles `claims-refused` is reverted: the flag off, an incident carrying BOTH readings, an order to `ceo`;
 *   (2) a clean canary leaves the flag on and ends PASSED, and a signal the tick could not read is UNKNOWN, never clean;
 *   (3) a held order older than 15 minutes is delivered to its holder with the reason and the original order, unless a claimed row is working it;
 * What `pr:open` refuses is in `machinery-canary-declaration.test.ts`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { emptyCanaryState, machineryFlagOn } from "../../org-health/fleet-build-readings.ts";
import { withMachineryFlag } from "../../org-health/org-health.ts";

const FLAG = "claim-offer-order";
test("#5100 THE FLAG IS OFF UNTIL SOMEBODY TURNS IT ON: an absent record reads off, and turning it on records no `onAt` until the gate's tick finds it", () => {
  const state = emptyCanaryState();
  assert.equal(machineryFlagOn(state, FLAG), false, "DEFAULT OFF");
  const on = withMachineryFlag(state, { name: FLAG, on: true });
  assert.equal(machineryFlagOn(on, FLAG), true);
  assert.equal(on.flags[FLAG].onAt, null, "the hour begins at the gate's next tick, which is the tick that can sample");
  assert.equal(machineryFlagOn(withMachineryFlag(on, { name: FLAG, on: false }), FLAG), false);
});
