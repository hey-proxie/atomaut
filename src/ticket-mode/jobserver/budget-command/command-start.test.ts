// @ts-check
/** HEY-294: what a command is started with */
import assert from "node:assert/strict";
import { test } from "node:test";

import { RUN_UNIT_ENV } from "../../run-scope/scope.ts";
import { BUS, OWN_BUS, ranOn } from "./budget-hosts.test.support.ts";

test("HEY-294: in a run the command gets no session bus, and a person's command keeps its own", async () => {
  const inRun = await ranOn({ env: { [BUS]: OWN_BUS } });
  assert.equal(inRun.env[BUS], "disabled:");
  const where = await ranOn({ env: { [BUS]: OWN_BUS }, scopes: false });
  assert.equal(where.env[BUS], "disabled:");
  const person = await ranOn({ env: { [BUS]: OWN_BUS, [RUN_UNIT_ENV]: "" } });
  assert.equal(person.env[BUS], OWN_BUS);
});
