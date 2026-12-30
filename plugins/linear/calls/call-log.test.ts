import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../../src/lib/present.ts";
import { temporaryDirectory } from "../../../src/lib/temporary-fixture.ts";
import { dependenciesWith, HOUR } from "../checks/calls-check.test.support.ts";
import { doctorChecks } from "../index.ts";
import { callLog, CALLS_FILE, describeCounts, isFlagged, readCounts } from "./call-log.ts";
import type { CallCounts } from "./call-log.types.ts";

test("more than one failure in a hundred calls is flagged: two in a hundred is, one in a hundred is not, and a single failure never is", () => {
  assert.equal(isFlagged({ calls: 100, failures: 2 }), true);
  assert.equal(isFlagged({ calls: 100, failures: 1 }), false, "exactly one in a hundred is not more than one in a hundred");
  assert.equal(isFlagged({ calls: 150, failures: 2 }), true);
  assert.equal(isFlagged({ calls: 300, failures: 2 }), false);
  assert.equal(isFlagged({ calls: 3, failures: 1 }), false, "one failure alone is not a rate");
  assert.equal(isFlagged({ calls: 0, failures: 0 }), false);
});

test("the log counts the attempts of the last hour: older ones drop out, so a bad hour does not shadow the next", () => {
  let clock = 1_000_000;
  const log = callLog({ stateDir: "", now: () => clock });
  log.record(true);
  clock += 10 * 60_000;
  log.record(false);
  assert.deepEqual(pick(log.record(false)), { calls: 3, failures: 1 });
  clock += HOUR - 10 * 60_000;
  assert.deepEqual(pick(log.record(false)), { calls: 3, failures: 0 }, "the failure of an hour ago is out of the window");
});

const pick = ({ calls, failures }: Pick<CallCounts, "calls" | "failures">) => ({ calls, failures });
/** The calls and failures a count file holds, read from `directory`. */
const writtenCountsIn = (directory: string) => {
  const text = readFileSync(join(directory, CALLS_FILE), "utf8");
  return pick(present(readCounts(text), "the linear call counts read from the file"));
};

test("the count is written to the state folder for doctor, a failure within a second of the last write waits for the next, and a state folder that cannot be written fails nothing", () => {
  const directory = temporaryDirectory("call-log-");
  let clock = 5000;
  const log = callLog({ stateDir: directory, now: () => clock });
  log.record(true);
  assert.deepEqual(writtenCountsIn(directory), { calls: 1, failures: 1 });
  clock += 500;
  log.record(true);
  assert.deepEqual(writtenCountsIn(directory), { calls: 1, failures: 1 }, "written at most once a second after a failure");
  clock += 1000;
  log.record(true);
  assert.deepEqual(writtenCountsIn(directory), { calls: 3, failures: 3 });
  const broken = callLog({ stateDir: directory, now: () => clock, write: () => { throw new Error("EROFS"); } });
  assert.deepEqual(pick(broken.record(true)), { calls: 1, failures: 1 }, "the count goes on in memory");
});

test("describeCounts and readCounts: the words a log line and a doctor row use, and a file that is not a count", () => {
  assert.equal(describeCounts({ calls: 140, failures: 2 }), "2 of 140 calls failed in the last hour (1.4%)");
  assert.equal(describeCounts({ calls: 0, failures: 0 }), "0 of 0 calls failed in the last hour");
  assert.equal(readCounts("not json"), null);
  assert.equal(readCounts(JSON.stringify({ at: 1, windowMs: 2, calls: "x", failures: 0 })), null);
});

test("the plugin's doctor rows include the calls row", async () => {
  const rows = await doctorChecks({}, dependenciesWith(undefined));
  assert.deepEqual(rows.map(({ name }) => name).includes("linear calls"), true);
});
