// @ts-check
/** Which run `budget run` is in, and the scope its command gets */
import assert from "node:assert/strict";
import { test } from "node:test";

import { RUN_UNIT_ENV } from "../../run-scope/scope.ts";
import { JOBS_ENV } from "../budget-arguments.ts";
import { command } from "../budget-command.test.support.ts";
import { main } from "../budget-command.ts";
import { BUS, OWN_BUS, ranOn } from "./budget-hosts.test.support.ts";

test("HEY-143: outside a run the command is run as it is, in no scope, so herdr never stops a person's command", async () => {
  const { deps, ran } = await command({ env: { [RUN_UNIT_ENV]: "" } });
  await main(["run", "--name=suite", "--", "make"], deps);
  assert.deepEqual(ran[0].argv, ["make"]);
});

test("HEY-143: where systemd-run does not work the command is run as it is, and the lease has no scope", async () => {
  const { deps, ran } = await command({ scopes: false });
  await main(["run", "--name=suite", "--", "make"], deps);
  assert.deepEqual(ran[0].argv, ["make"]);
  assert.equal(ran[0].env[JOBS_ENV], "12");
});

test("HEY-294: a run whose pane names no unit is known by its cgroup, and an empty name or another cgroup is no run", async () => {
  const cgroup = "/user.slice/agent-org-runs.slice/agent-org-run-reviewer_7-123.scope";
  const bare = { [RUN_UNIT_ENV]: undefined, [BUS]: OWN_BUS };
  const found = await ranOn({ env: bare, cgroup });
  assert.ok(found.argv.includes("--unit=agent-org-run-reviewer_7-cmd-771.scope"), found.argv.join(" "));
  assert.equal(found.env[BUS], "disabled:");
  const grouped = await ranOn({ env: bare, cgroup: `${cgroup}/commands` });
  assert.ok(grouped.argv.includes("--unit=agent-org-run-reviewer_7-cmd-771.scope"), "HEY-612: from a group of the run's scope");
  for (const over of [{ env: bare, cgroup: "/user.slice/app.slice/app-term.scope" }, { env: bare }, { env: { [RUN_UNIT_ENV]: "" }, cgroup }]) {
    const { argv } = await ranOn(over);
    assert.deepEqual(argv, ["make"]);
  }
});
