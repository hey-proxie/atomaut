// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the clock, the files and the deps are injected; nothing reaches Linear or the disk beyond a temporary folder
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../src/lib/temporary-fixture.ts";
import { fakePluginDependencies } from "../../src/plugins/fakes/dependencies.ts";
import { callLog, CALLS_FILE, describeCounts, isFlagged, readCounts, WINDOW_MS } from "./call-log.ts";
import type { CallCounts } from "./call-log.types.ts";
import { callsCheck } from "./checks.ts";
import { doctorChecks } from "./index.ts";

const HOUR = WINDOW_MS;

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
  return pick(readCounts(text)!);
};

test("the count is written to the state folder for doctor, a failure within a second of the last write waits for the next, and a state folder that cannot be written fails nothing", () => {
  const directory = temporaryDirectory("call-log-");
  let clock = 5_000;
  const log = callLog({ stateDir: directory, now: () => clock });
  log.record(true);
  assert.deepEqual(writtenCountsIn(directory), { calls: 1, failures: 1 });
  clock += 500;
  log.record(true);
  assert.deepEqual(writtenCountsIn(directory), { calls: 1, failures: 1 }, "written at most once a second after a failure");
  clock += 1_000;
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

const NOW = 10 * HOUR;
const dependenciesWith = (file: string | undefined) => fakePluginDependencies({ stateDir: "/state", readFile: (path) => { if (file !== undefined && path === `/state/${CALLS_FILE}`) return file; throw new Error("ENOENT"); } });
const written = (calls: number, failures: number, at = NOW - 60_000) => JSON.stringify({ at, windowMs: HOUR, calls, failures });

test("doctor's linear calls row fails above one failure in a hundred over the last hour, says the rate, and names where to look", () => {
  const bad = callsCheck(dependenciesWith(written(120, 4)), NOW);
  assert.deepEqual([bad.name, bad.ok, bad.detail], ["linear calls", false, "4 of 120 calls failed in the last hour (3.3%)"]);
  assert.match(bad.fix ?? "", /Linear: a call failed/);
  const fine = callsCheck(dependenciesWith(written(400, 2)), NOW);
  assert.deepEqual([fine.ok, fine.detail], [true, "2 of 400 calls failed in the last hour (0.5%)"]);
});

test("doctor's linear calls row passes where there is nothing to flag: no file, and a count older than the hour", () => {
  assert.equal(callsCheck(dependenciesWith(undefined), NOW).ok, true);
  assert.match(callsCheck(dependenciesWith(undefined), NOW).detail, /no call to Linear yet/);
  const stale = callsCheck(dependenciesWith(written(50, 20, NOW - HOUR - 1)), NOW);
  assert.deepEqual([stale.ok, stale.detail], [true, "the board has made no call to Linear in the last hour"]);
});

test("doctor's linear calls row fails when the count is there but unknown: not JSON, the wrong shape, or unreadable", () => {
  for (const file of ["{", "not json", JSON.stringify({ at: NOW, windowMs: HOUR, calls: "x", failures: 0 })]) assertUnknownCount(file);
  const unreadable = fakePluginDependencies({ stateDir: "/state", readFile: () => { throw Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" }); } });
  const row = callsCheck(unreadable, NOW);
  assert.deepEqual([row.ok, /could not be read .*EACCES/.test(row.detail)], [false, true]);
});

/** Checks that the calls row of a count written as `file` fails as unknown, with the fix that writes it afresh. */
function assertUnknownCount(file: string): void {
  const row = callsCheck(dependenciesWith(file), NOW);
  assert.deepEqual([row.ok, /unknown/.test(row.detail)], [false, true], file);
  assert.match(row.fix ?? "", /writes .* afresh/);
}

test("the plugin's doctor rows include the calls row", async () => {
  const rows = await doctorChecks({}, dependenciesWith(undefined));
  assert.deepEqual(rows.map(({ name }) => name).includes("linear calls"), true);
});
