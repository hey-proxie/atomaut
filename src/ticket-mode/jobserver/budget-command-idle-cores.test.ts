/** HEY-541: what `budget run` asks for a script, and what `atomaut budget` says of leases that use far fewer cores than they have */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { GB, hostSample, scopeSample } from "../host-pressure/samples.test.support.ts";
import { command } from "./budget-command.test.support.ts";
import { main } from "./budget-command.ts";
import { UNIT_A } from "./desk.test.support.ts";
import type { Ask } from "./index.types.ts";
import type { Named } from "./resizing/idle-cores.test.types.ts";

const scopes = ["agent-org-run-HEY_1-cmd-1.scope", "agent-org-run-HEY_1-cmd-2.scope"];

test("HEY-541: `budget run` of a script names no cores and is not one process, so its lease is watched", async () => {
  const made = await command();
  const asks: Ask[] = [];
  const acquire = made.desk.acquire.bind(made.desk);
  made.desk.acquire = (ask, reply) => {
    asks.push(ask);
    return acquire(ask, reply);
  };
  await main(["run", "--name=runtime-tests", "--", "sh", "all-runtime.sh"], made.deps);
  assert.deepEqual([asks[0].jobs, asks[0].single, asks[0].elastic, asks[0].scope === undefined], [undefined, undefined, undefined, false]);
});

test("HEY-541: `atomaut budget` says which lease gave cores back and which named its cores and is mostly idle, over the socket", async () => {
  const { desk, deps, out, world } = await command();
  assert.equal(await main([], deps), 0);
  assert.doesNotMatch(out.join("\n"), /used at most/);
  world.sample = hostSample({ inUse: 0.1, scopes: scopes.map((scope) => scopeSample({ unit: UNIT_A, scope, bytes: GB, cores: 0.9 })) });
  desk.hold({ pid: 1, name: "py-tests", jobs: 6, memoryBytes: GB, at: 0, scope: scopes[0] });
  desk.hold({ pid: 2, name: "replay", jobs: 6, asked: 6, memoryBytes: GB, at: 0, scope: scopes[1] });
  desk.sweep();
  world.now += 180_000;
  desk.sweep();
  await main([], deps);
  const said = present(out.at(-1), "the last line the budget command printed").split("\n").filter((line) => line.includes("used at most"));
  assert.deepEqual(said, [
    "py-tests (HEY-1) gave back 4 of its 6 cores: it used at most 0.9 in 3 min and named no --jobs",
    "replay (HEY-2) named --jobs=6 and keeps them, but used at most 0.9 in 3 min",
  ]);
  await main(["--json"], deps);
  const lastLine = present(out.at(-1), "the last line the budget command printed");
  assert.deepEqual(JSON.parse(lastLine).idleCores.map((each: Named) => each.name), ["py-tests", "replay"]);
});

test("HEY-541: one idle lease alone is said too", async () => {
  const { desk, deps, out, world } = await command();
  world.sample = hostSample({ inUse: 0.1, scopes: [scopeSample({ unit: UNIT_A, scope: scopes[0], bytes: GB, cores: 0.9 })] });
  desk.hold({ pid: 1, name: "py-tests", jobs: 6, memoryBytes: GB, at: 0, scope: scopes[0] });
  desk.sweep();
  world.now += 180_000;
  desk.sweep();
  await main([], deps);
  assert.match(present(out.at(-1), "the last line the budget command printed"), /py-tests \(HEY-1\) gave back 4 of its 6 cores/);
});
