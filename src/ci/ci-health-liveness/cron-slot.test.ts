/** The workflow's weekly slot. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { MONDAY_SLOT, SLOT_AT } from "../ci-health-liveness.test.support.ts";
import { latestSlot, slotFromWorkflow } from "./cron-slot.ts";

test("the cron is read from the workflow file: exactly one plain `m h * * d`, else no slot", () => {
  assert.deepEqual(slotFromWorkflow('on:\n  schedule:\n    # note\n    - cron: "43 6 * * 1"\n'), MONDAY_SLOT);
  assert.deepEqual(slotFromWorkflow("  - cron: '0 7 * * 0'"), { minute: 0, hour: 7, weekday: 0 });
  assert.equal(present(slotFromWorkflow("  - cron: '0 7 * * 7'"), "the schedule slot read from the cron line").weekday, 0);
  for (const text of ["on:\n  workflow_dispatch:\n", '- cron: "17 6 * * *"', '- cron: "*/5 * * * 1"', '- cron: "43 6 * * 1"\n- cron: "13 7 * * 1"', '- cron: "61 6 * * 1"', '- cron: "43 6 * * 8"']) {
    assert.equal(slotFromWorkflow(text), null, text);
  }
});

test("the latest slot is the Monday 06:43 at or before now", () => {
  assert.equal(latestSlot(new Date("2026-10-05T14:00:00Z"), MONDAY_SLOT).toISOString(), SLOT_AT);
  assert.equal(latestSlot(new Date(SLOT_AT), MONDAY_SLOT).toISOString(), SLOT_AT);
  assert.equal(latestSlot(new Date("2026-10-05T06:42:00Z"), MONDAY_SLOT).toISOString(), "2026-09-28T06:43:00.000Z");
  assert.equal(latestSlot(new Date("2026-10-04T23:00:00Z"), MONDAY_SLOT).toISOString(), "2026-09-28T06:43:00.000Z");
});
