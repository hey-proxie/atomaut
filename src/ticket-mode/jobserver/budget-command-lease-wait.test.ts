/** HEY-506: a wait for a lease is named to the suite slot the command may run in, so its holder is not taken for idle */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { hasFeatures } from "../../plugins/has-features.ts";
import { startTimeOf } from "../../suite-slots/suite-slot-record.ts";
import { command } from "./budget-command.test.support.ts";
import { main } from "./budget-command.ts";
import { liveDependencies } from "./live-dependencies.ts";

test("a run's wait for its lease is named from before the ask until it is answered, not while the command runs", async () => {
  for (const argv of [["run", "--name=build", "--", "true"], ["acquire", "--name=build", "--wait"]]) await assertNamedAround(argv);
});

/** Run `budget` with `argv`, and check when its wait was named and when it was answered. */
async function assertNamedAround(argv: readonly string[]): Promise<void> {
  const made = await command();
  const events: string[] = [];
  const record = (event: string): void => {
    events.push(`${event} with ${made.desk.leases().length} leased and ${made.ran.length} run`);
  };
  const leaseWait = async () => {
    record("named");
    return async () => record("answered");
  };
  assert.equal(await main(argv, { ...made.deps, leaseWait }), 0);
  assert.deepEqual(events, ["named with 0 leased and 0 run", "answered with 1 leased and 0 run"], argv[0]);
}

test("the record of a wait for a lease holds this process's start time in the slot folder, and goes with the answer", async () => {
  const directory = temporaryDirectoryForFile("lease-wait-");
  const live = liveDependencies({ ATOMAUT_SUITE_SLOT_DIR: directory });
  assert.ok(hasFeatures(live, "leaseWait"));
  const answered = await live.leaseWait();
  const file = join(directory, `on-lease-${process.pid}`);
  assert.equal(readFileSync(file, "utf8"), `${startTimeOf(process.pid)}\n`);
  await answered();
  assert.equal(existsSync(file), false);
});

test("the budget lists a parked lease by the cores it gave back", async () => {
  const made = await command();
  made.desk.acquire({ pid: 1, name: "check", jobs: 8 }, () => {});
  made.desk.park(1, {});
  assert.equal(await main([], made.deps), 0);
  assert.match(made.out.join("\n"), /parked: check gave back 8 cores while its test suite waits to start/);
});
