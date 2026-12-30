/** The `linear calls` doctor row. */

import assert from "node:assert/strict";
import { test } from "node:test";

import { fakePluginDependencies } from "../../../src/plugins/fakes/dependencies.ts";
import { dependenciesWith, HOUR, NOW, written } from "./calls-check.test.support.ts";
import { callsCheck } from "./calls-check.ts";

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
