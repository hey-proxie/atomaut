/** The fleet batch: every open fleet-gated row offered as one order, and the waits and screens that take a row out of it. */
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

import { forgetActivation } from "../../plugins/active.ts";
import { forgetRefusedReads } from "../../ticket-port/rows-by-label.ts";
import { FLEET_GATED_SELECTOR } from "../../work-gate/causes/rows-fleet-batch.ts";

afterEach(() => forgetActivation());

beforeEach(() => forgetRefusedReads());

/** The two milestones the batch reads the same way: the version-one path, and the one an off-path row lands on. Literals, since the feeders no longer carry either as a constant. */
const ON_PATH = "Road to version one";

const batchRow = (rowNumber: number, milestone: string | null = ON_PATH) => ({
  number: rowNumber,
  labels: [{ name: "fleet-gated" }],
  milestone: milestone === null ? null : { title: milestone },
});

test("#2443: the selector is ONE object, and its two halves name the same label", () => {
  assert.deepEqual([...FLEET_GATED_SELECTOR.listArgs], ["--label", FLEET_GATED_SELECTOR.label]);
  assert.ok(FLEET_GATED_SELECTOR.matches(batchRow(1)), "the local half accepts a fleet-gated row");
  assert.ok(!FLEET_GATED_SELECTOR.matches({ number: 2, labels: [{ name: "backlog" }] }),
    "and refuses a row without the label");
});
