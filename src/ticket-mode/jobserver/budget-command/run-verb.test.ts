// @ts-check
/** HEY-223: what `budget run` is refused for */
import assert from "node:assert/strict";
import { test } from "node:test";

import { JOBS_ENV, RUN_ENV } from "../budget-arguments.ts";
import { command } from "../budget-command.test.support.ts";
import { main } from "../budget-command.ts";

test("HEY-223: a run inside a run is refused, takes no lease and runs nothing", async () => {
  const { deps, desk, err, ran } = await command({ env: { [RUN_ENV]: "41:outer", [JOBS_ENV]: "4" } });
  assert.equal(await main(["run", "--name=inner", "--", "make"], deps), 1);
  assert.deepEqual(err, ["budget run: already inside budget run outer (pid 41); the child must not re-launch itself"]);
  assert.deepEqual([ran, desk.leases()], [[], []]);
});

test("HEY-223: a run inside a run of an earlier release, which set only the jobs, is refused the same way", async () => {
  const { deps, desk, err, ran } = await command({ env: { [JOBS_ENV]: "4" } });
  assert.equal(await main(["run", "--name=inner", "--", "make"], deps), 1);
  assert.deepEqual(err, ["budget run: already inside budget run (ATOMAUT_BUDGET_JOBS is set); the child must not re-launch itself"]);
  assert.deepEqual([ran, desk.leases()], [[], []]);
});
