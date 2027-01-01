/** HEY-655: a break check inside a `budget run` starts on no more cores than the board says that run holds */
import assert from "node:assert/strict";
import { test } from "node:test";

import { CORES_ENV, JOBS_ENV, RUN_ENV } from "../../ticket-mode/jobserver/budget-arguments.ts";
import { keptEnvironment } from "./kept-cores.ts";

const INSIDE = { [RUN_ENV]: "41:verify", [JOBS_ENV]: "13" };

test("HEY-655: the board is asked for the run this is in, and fewer cores than told are what the copies get", async () => {
  const pids: number[] = [];
  const environment = await keptEnvironment(INSIDE, async (_, pid) => (pids.push(pid), 10));
  assert.deepEqual([pids, environment[JOBS_ENV], environment[CORES_ENV]], [[41], "10", undefined]);
  const wide = await keptEnvironment({ ...INSIDE, [CORES_ENV]: "13" }, async () => 10);
  assert.equal(wide[CORES_ENV], "10");
});

test("HEY-655: the environment stands where the board says nothing, or no fewer cores, or this is in no run", async () => {
  assert.equal(await keptEnvironment(INSIDE, async () => null), INSIDE);
  assert.equal(await keptEnvironment(INSIDE, async () => 14), INSIDE);
  const outside = { [JOBS_ENV]: "13" };
  assert.equal(await keptEnvironment(outside, async () => assert.fail("no run to ask of")), outside);
});
