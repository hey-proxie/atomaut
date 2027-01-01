/** HEY-655: a break check inside a `budget run` starts on no more cores than the board says that run holds */
import assert from "node:assert/strict";
import { test } from "node:test";

import { CORES_ENV, JOBS_ENV, RUN_ENV } from "../../ticket-mode/jobserver/budget-arguments.ts";
import type { JobserverClient, KeptAnswer, ShareSeams } from "../../ticket-mode/jobserver/index.types.ts";
import { keptByBoard, keptEnvironment, keptShare } from "./kept-cores.ts";
import type { KeptShare } from "./kept-cores.types.ts";

const INSIDE = { [RUN_ENV]: "41:verify", [JOBS_ENV]: "13" };

/** The share of a break check inside a run that now holds 10 cores, which asks for `most` runs at once. */
const share = (most: number): Promise<KeptShare> => keptShare({ environment: INSIDE, askKept: async () => 10 }, { memoryBytes: 1024 ** 3, most });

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
  assert.equal(await keptEnvironment(INSIDE, async () => 13), INSIDE);
  const outside = { [JOBS_ENV]: "13" };
  assert.equal(await keptEnvironment(outside, async () => assert.fail("no run to ask of")), outside);
});

/** The seams of a command whose board answers `answer` when told to keep a lease's cores. */
const seamsAnswering = (answer: KeptAnswer): ShareSeams => ({ connect: async () => ({ keep: async () => answer, [Symbol.dispose]: () => {} }) as unknown as JobserverClient, local: async () => assert.fail("no estimate is asked for"), err: () => {} });

test("HEY-655: a board that keeps the lease says how many cores it holds, and one that refuses says nothing", async () => {
  assert.deepEqual([await keptByBoard(seamsAnswering({ ok: true, jobs: 10 }), 41), await keptByBoard(seamsAnswering({ ok: false, reason: "unknown op" }), 41)], [10, null]);
});

test("HEY-655: a break check inside a run tries no more at once than the run now holds, than it asks for, or than memory fits", async () => {
  const [few, many] = [await share(4), await share(20)];
  assert.deepEqual([few.jobs, many.jobs, few.environment[JOBS_ENV]], [4, 10, "10"]);
});
