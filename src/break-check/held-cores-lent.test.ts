/** HEY-616: what a break check's copies do not use of its cores is lent, and its next copy may use what nobody took */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../lib/present.ts";
import { hostSample, scopeSample } from "../ticket-mode/host-pressure/samples.test.support.ts";
import { command, GB } from "../ticket-mode/jobserver/budget-command.test.support.ts";
import { main } from "../ticket-mode/jobserver/budget-command.ts";
import type { CommandDependencies } from "../ticket-mode/jobserver/index.types.ts";
import { askerOver, heldBy } from "./host-share/held-cores.ts";
import type { HeldCoresSetup } from "./host-share/held-cores.types.ts";

const heldCoresOf = (setup: HeldCoresSetup) => heldBy(setup).take;

test("HEY-634: a break check given all of its 8 cores has 1 booked and 7 lent as it starts", async () => {
  const made = await command();
  let seen: unknown[] = [];
  const check: CommandDependencies["run"] = async (_argv, environment) => {
    const { jobs, lent } = present(made.desk.leases()[0], "the check's lease");
    seen = [jobs, lent, environment.ATOMAUT_BUDGET_JOBS];
    return 0;
  };
  assert.equal(await main(["run", "--elastic", "--own-jobs", "--jobs=8", "--min-jobs=1", "--name=break-check", "--", "check"], { ...made.deps, run: check }), 0);
  assert.deepEqual(seen, [1, 7, "8"]);
});

/** A break check's lease of 8 cores, whose copies use 1 for the whole window the board watches: what is booked and lent then, and the cores its next copy has. */
async function idleCheckOfEight(): Promise<[number, number | undefined, string | undefined]> {
  const made = await command();
  let seen: [number, number | undefined, string | undefined] = [0, undefined, undefined];
  const check: CommandDependencies["run"] = async (_argv, environment) => {
    const lease = present(made.desk.leases()[0], "the check's lease");
    made.world.sample = hostSample({ scopes: [scopeSample({ unit: present(lease.unit, "its run"), scope: present(lease.scope, "its scope"), bytes: GB, cores: 1 })] });
    for (let look = 0; look <= 12; look++) {
      made.world.now += 5000;
      made.desk.sweep();
    }
    const { jobs, lent } = present(made.desk.leases()[0], "the check's lease");
    const part = await heldCoresOf({ environment, copies: 1, say: () => {}, ask: askerOver({ ...made.deps, env: environment }) })();
    seen = [jobs, lent, part.told.ATOMAUT_BUDGET_JOBS];
    return 0;
  };
  assert.equal(await main(["run", "--elastic", "--own-jobs", "--jobs=8", "--name=break-check", "--", "check"], { ...made.deps, run: check }), 0);
  return seen;
}

test("HEY-616: a break check that holds 8 cores while its copies used 1 for 60 s has 2 booked and 6 lent, and its next copy may use the 8 while nobody took them", async () => {
  assert.deepEqual(await idleCheckOfEight(), [2, 6, "8"]);
});
