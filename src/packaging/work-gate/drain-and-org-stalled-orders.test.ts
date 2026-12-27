/** What a drain withholds and what it still delivers, and the shape of the org-stalled order. */
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { homeHostConfig } from "../../host/host-config.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { draining, DRAIN_MARKER } from "../../work-gate/reads/read-memo-and-exit.ts";
import { CAUSES, START_CAUSES } from "../../failures/cause-declaration.ts";
import { forgetRefusedReads } from "../../ticket-port/rows-by-label.ts";

afterEach(() => forgetActivation());

beforeEach(() => forgetRefusedReads());

test("the drain switch is a FILE, because turning a window on and off is an ssh away", () => {
  assert.equal(DRAIN_MARKER, join(homeHostConfig().stateDir ?? "", "drain"),
    "it sits beside the wake ledger: one directory holds the org's runtime state");
  assert.equal(draining("/some/marker", () => true), true);
  assert.equal(draining("/some/marker", () => false), false);
});

test("org-stalled is a JUDGMENT cause and a START cause, and both matter", () => {
  assert.ok(CAUSES.includes("org-stalled"), "it must be in CAUSES or worker-profile refuses it at run time");
  assert.ok(START_CAUSES.includes("org-stalled"),
    "a drain makes the org idle ON PURPOSE -- a switch that fires during a transfer window is one people "
    + "learn to ignore");
});
