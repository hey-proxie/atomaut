/** HEY-525: what `budget run` caps and says of a command that names no memory */
import assert from "node:assert/strict";
import { test } from "node:test";

import { FLOOR, hostSample } from "../host-pressure/samples.test.support.ts";
import { MEMORY_ENV } from "./budget-arguments.ts";
import { command, GB } from "./budget-command.test.support.ts";
import { main } from "./budget-command.ts";

test("HEY-525: a command nothing is known of is capped by what it is allowed, not by the smaller booking, and is told so", async () => {
  const { deps, ran, err } = await command();
  assert.equal(await main(["run", "--name=unknown", "--jobs=8", "--", "make"], deps), 0);
  assert.ok(ran[0]!.argv.includes(`MemoryMax=${12 * GB}`), ran[0]!.argv.join(" "));
  assert.equal(ran[0]!.env[MEMORY_ENV], String(8 * GB));
  assert.equal(err[0], "budget: 8 jobs, 4.0 GB for unknown (no --memory named: may use 8.0 GB, stopped past 12.0 GB; what it does not use goes back)");
});

test("HEY-525: an unknown command cut by memory is told what each job is allowed, which is what cut it", async () => {
  const { deps, err, world } = await command();
  world.sample = hostSample({ availableBytes: 10 * GB + FLOOR });
  await main(["run", "--name=unknown", "--jobs=12", "--", "make"], deps);
  assert.match(err[0]!, /memory fits 8 at 1\.0 GB each/);
});
