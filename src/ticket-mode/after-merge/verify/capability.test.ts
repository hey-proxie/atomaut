import assert from "node:assert/strict";
import { test } from "node:test";

import type { CheckRecord, ChecksFile } from "../checks.ts";
import type { CHECK_RUNNERS } from "./capability.ts";
import { capabilityOf, capabilityRequest, endNeedWithNothingToFile, hostRunners, missingCapabilities, parkCheck, recordCapabilityRequest, routeParked, runnerWith } from "./capability.ts";

const check = (id: string, over: Partial<CheckRecord> = {}): CheckRecord => ({
  id, key: id.split("#", 1)[0], url: null, line: `The line of ${id}.`, owner: null, runner: "agent", listedAt: Number(id.split("-", 2)[1].split("#", 1)[0]), state: "open", verifier: { run: "c1", tries: 1 }, ...over,
});
const fileOf = (...checks: CheckRecord[]): ChecksFile => ({ checks: Object.fromEntries(checks.map((one) => [one.id, one])) });
const MAC: readonly (typeof CHECK_RUNNERS)[number][] = [{ name: "mac-runner", has: ["chairman-mac"] }];

test("A11-361: a capability is a short name in lower case words joined by hyphens", () => {
  assert.deepEqual(["Chairman Mac", "board_key", "x".repeat(41), "two things!", "", 5].map(capabilityOf), ["chairman-mac", "board-key", null, null, null, null]);
  assert.equal(runnerWith("chairman-mac", MAC), "mac-runner");
  assert.equal(runnerWith("board-key", MAC), null);
});

test("A11-361: a parked check stays open and carries what it lacks; it is not failed and has no result", () => {
  const parked = parkCheck(fileOf(check("A11-314#1")), "A11-314#1", { capability: "chairman-mac", why: "needs the Mac", now: 1 }).checks["A11-314#1"];
  assert.deepEqual([parked.state, parked.result, parked.verifier, parked.needs], ["open", undefined, { run: null, tries: 1 }, { capability: "chairman-mac", why: "needs the Mac" }]);
  const closed = fileOf(check("A11-315#1", { state: "passed" }));
  assert.equal(parkCheck(closed, "A11-315#1", { capability: "chairman-mac", why: "x", now: 1 }), closed, "a closed check is not parked");
});

test("A11-361: the missing capabilities are listed once each, with every check parked on them, and none once a ticket is filed or a runner has it", () => {
  let file = fileOf(check("A11-314#1"), check("A11-320#1"), check("A11-325#1"));
  file = parkCheck(file, "A11-325#1", { capability: "board-key", why: "b", now: 1 });
  file = parkCheck(file, "A11-320#1", { capability: "chairman-mac", why: "m2", now: 1 });
  file = parkCheck(file, "A11-314#1", { capability: "chairman-mac", why: "m1", now: 1 });
  const missing = missingCapabilities(file);
  assert.deepEqual(missing.entries().map(([capability, checks]) => [capability, checks.map(({ id }) => id)]).toArray(), [["chairman-mac", ["A11-314#1", "A11-320#1"]], ["board-key", ["A11-325#1"]]]);
  assert.deepEqual(missingCapabilities(file, MAC).keys().toArray(), ["board-key"], "a runner that has it takes the checks: no ticket");
  const filed = recordCapabilityRequest(file, "chairman-mac", "f7");
  assert.deepEqual(missingCapabilities(filed).keys().toArray(), ["board-key"]);
  assert.deepEqual(["A11-314#1", "A11-320#1", "A11-325#1"].map((id) => filed.checks[id].needs?.request), ["f7", "f7", undefined]);
  assert.equal(recordCapabilityRequest(filed, "chairman-mac", "f8"), filed, "recorded once");
});

test("A11-361: a check parked later on a capability whose ticket is filed carries that request and files none", () => {
  const parked = parkCheck(fileOf(check("A11-314#1"), check("A11-329#1")), "A11-314#1", { capability: "chairman-mac", why: "m", now: 1 });
  const filed = recordCapabilityRequest(parked, "chairman-mac", "f7");
  const later = parkCheck(filed, "A11-329#1", { capability: "chairman-mac", why: "m", now: 1 });
  assert.equal(later.checks["A11-329#1"].needs?.request, "f7");
  assert.equal(missingCapabilities(later).size, 0);
});

test("A11-361: a parked check is routed to a runner that has what it needs, and the mark leaves when none does", () => {
  const parked = parkCheck(fileOf(check("A11-314#1")), "A11-314#1", { capability: "chairman-mac", why: "m", now: 1 });
  const routed = routeParked(parked, MAC);
  assert.equal(routed.checks["A11-314#1"].needs?.routedTo, "mac-runner");
  assert.equal(routeParked(routed, MAC), routed, "once");
  assert.equal(routeParked(routed, []).checks["A11-314#1"].needs?.routedTo, undefined);
  const parkedWithRunners = parkCheck(fileOf(check("A11-314#1")), "A11-314#1", { capability: "chairman-mac", why: "m", runners: MAC, now: 1 });
  assert.equal(parkedWithRunners.checks["A11-314#1"].needs?.routedTo, "mac-runner");
});

test("A11-361: a capability's ticket names what is missing and each check that waits, and is not a failed check's follow-up", () => {
  const checks = [check("A11-314#1", { needs: { capability: "chairman-mac", why: "opens the app" } })];
  const text = capabilityRequest("chairman-mac", checks);
  assert.match(text, /^Runner needed: chairman-mac\./);
  assert.ok(text.includes("- A11-314#1: The line of A11-314#1.") && text.includes("opens the app"));
  assert.doesNotMatch(text, /Follow-up to/);
});

test("HEY-412: a check parked on a planted failing unit is routed to this host's verifier, and files no further ticket", () => {
  assert.equal(runnerWith("plant-failing-unit", hostRunners("linux")), "this host's verifier run");
  assert.equal(runnerWith("plant-failing-unit", hostRunners("darwin")), null, "a host with no systemd cannot plant, so its capability stays missing and is filed");
  const needs = { capability: "plant-failing-unit", why: "no permitted way to make a failure" };
  for (const request of [{}, { request: "f7" }]) assertRouted(fileOf(check("HEY-364#1", { verifier: { run: null, tries: 1 }, needs: { ...needs, ...request } })));
});

function assertRouted(parked: ChecksFile): void {
  const runners = hostRunners("linux");
  assert.equal(routeParked(parked, runners).checks["HEY-364#1"].needs?.routedTo, "this host's verifier run");
  assert.equal(missingCapabilities(parked, runners).size, 0);
}

test("HEY-491: a capability's ticket says a run by hand is recorded with record_check, with each check's call", () => {
  const text = capabilityRequest("chairman-mac", [check("A11-314#1"), check("A11-315#1")]);
  assert.ok(text.includes("The ticket and its ask name this call, not a raw POST:"));
  for (const id of ["A11-314#1", "A11-315#1"]) assert.ok(text.includes(`- record_check(id: "${id}", result: "passed" or "failed", evidence: "<one line saying what was seen>", confirm: true)`));
});

test("HEY-555: a lack that was declined once is routed to a runner that now has it, not closed", () => {
  const declined = { capability: "chairman-mac", reason: "fixed" };
  const file = fileOf({ ...check("A11-314#1"), declinedNeed: declined });
  const parked = parkCheck(file, "A11-314#1", { capability: "chairman-mac", why: "m", runners: MAC, now: 1 });
  assert.deepEqual([parked.checks["A11-314#1"].state, parked.checks["A11-314#1"].needs?.routedTo], ["open", "mac-runner"]);
});

test("HEY-555: a closed check is not given back by a capability request with nothing to file", () => {
  const needs = { capability: "chairman-mac", why: "m", request: "w1" };
  const file = fileOf(check("A11-314#1", { state: "failed", needs }));
  assert.equal(endNeedWithNothingToFile(file, new Map([["w1", { reason: "fixed", tickets: [] }]])), file);
});

test("HEY-613: a check parked on sqlite3 with one try used is routed to this host's verifier run on Linux and macOS, and no ticket is asked for", () => {
  for (const platform of ["linux", "darwin"] as const) assertSqliteRouted(platform);
});

function assertSqliteRouted(platform: NodeJS.Platform): void {
  const runners = hostRunners(platform);
  const parked = fileOf(check("HEY-43#1", { verifier: { run: null, tries: 1 }, needs: { capability: "sqlite3", why: "no sqlite3 program" } }));
  assert.equal(routeParked(parked, runners).checks["HEY-43#1"].needs?.routedTo, "this host's verifier run", platform);
  assert.equal(missingCapabilities(parked, runners).size, 0, platform);
}
