/** The `tracker states` row. */

import assert from "node:assert/strict";
import { test } from "node:test";

import { trackerRows } from "../checks.ts";
import { dependenciesWith, emptyTeam, preflightOf } from "./tracker-rows.test.support.ts";

test("HEY-8: a state the settings leave unset is not checked, and both settings naming one state check it once", async () => {
  const { fake } = emptyTeam();
  const states = async (settings: Record<string, unknown>) => {
    const rowsOf = await trackerRows(settings, dependenciesWith(), preflightOf(fake));
    return rowsOf[0];
  };
  const unsetRow = await states({});
  assert.deepEqual([unsetRow.ok, unsetRow.detail], [true, "no planned or working state is set, so none is checked"]);
  const doingRow = await states({ workingState: "Doing" });
  assert.equal(doingRow.detail.startsWith('team FAKE lacks the state "Doing" (started)'), true);
  const twiceRow = await states({ workingState: "Doing", plannedState: "Doing" });
  assert.equal(twiceRow.detail.startsWith('team FAKE lacks the state "Doing" (unstarted)'), true);
});
