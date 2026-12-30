import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { absentSeats } from "../../agents/herdr-agents.ts";
import { persistentSeatNotes } from "../../host-units/gh-wrapper-and-notes.ts";
import { driftReport } from "../../host-units/host-check/host-check-report.ts";
import { persistentSeatDrift } from "../../host-units/session-drift/session-and-seat-drift.ts";
import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { RECIPIENT } from "../../messaging/converse.ts";
import { persistentRoles, roleBriefPath } from "../../project/project-roles.ts";
import { trackedTopLevelDirectories } from "../../specs/region-paths.ts";
import { SEAT_START_FLAGS } from "../../ticket-mode/liaison/seat-launch.ts";

const scratch = temporaryDirectoryForFile("seat-3539-");

const BRIEF = ".agent-org/roles/liaison.md";

/**
 * A roster with one persistent seat and the non-persistent roles that must NOT be read as seats.
 * @param name the file's name inside the scratch directory
 * @param live the sessions the roster lists, one object each
 */
function rosterFile(name: string, live: object[]): string {
  const path = join(scratch, name);
  writeFileSync(path, JSON.stringify({ live }));
  return path;
}
const ROSTER = rosterFile("sessions.json", [
  { name: "ceo", role: "ceo" },
  { name: "orchestrator", role: "orchestrator" },
  { name: "liaison", role: "liaison", persistent: true, brief: BRIEF },
  { name: "worker-capture", role: "engineer" },
  { name: "reviewer-3539", role: "reviewer" },
]);

const STANDING: [string, string][] = [["ceo", "idle"], ["orchestrator", "idle"]];

/** The fixture's roster does not mark the liaison persistent, so the routing tie is checked only in the project's own roster. */
const SKIP_FIXTURE = trackedTopLevelDirectories().includes("packages") ? false
  : "the fixture roster (.agent-org/roles/sessions.json) does not mark the liaison persistent, so the routing tie is absent there by design";

test("1: an absent persistent seat is named, and a non-persistent absent role is not", () => {
  const seats = persistentRoles(ROSTER);
  assert.deepEqual(seats, ["liaison"], "the fixture roster marks exactly one seat persistent");
  assert.deepEqual(absentSeats(seats, STANDING.map(([label]) => ({ label }))), ["liaison"]);
});

test("1: a seat is present in EVERY status herdr reports, and none of them is named", () => {
  for (const status of ["idle", "working", "blocked", "unknown", "done"]) {
    assert.deepEqual(absentSeats(["liaison"], [{ label: "liaison", status }, ...STANDING.map(([label]) => ({ label }))]), [], status);
  }
});

test("1: the non-persistent roles are never named, however absent", () => {
  const everyRole = ["ceo", "orchestrator", "liaison", "worker-capture", "reviewer-3539"];
  const named = absentSeats(persistentRoles(ROSTER), []);
  assert.deepEqual(named, ["liaison"], "the control: with an empty listing the one persistent seat IS named");
  assert.ok(everyRole.filter((r) => r !== "liaison").every((r) => !named.includes(r)));
});

test("2: the finding names the seat, the report carries the line, and a present seat produces neither", () => {
  const absent = persistentSeatDrift({ seats: ["liaison"], agents: [] });
  assert.equal(absent.length, 1, "the control: an absent seat IS a finding");
  assert.match(driftReport(absent), /seat liaison: PERSISTENT SEAT NOT RUNNING/);
  assert.match(driftReport(absent), /NOT fixed by the remedy below -- it is a process/, "host:install starts no seat, and the report says so");
  const present = persistentSeatDrift({ seats: ["liaison"], agents: [{ label: "liaison", status: "blocked" }] });
  assert.deepEqual(present, []);
});

test("2: an unreadable roster or an unreadable herdr is UNKNOWN by name, never clean", () => {
  const noHerdr = persistentSeatNotes({ seats: ["liaison"], agents: null });
  assert.match(noHerdr[0].detail, /herdr's workspace listing could not be read/);
  const noRoster = persistentSeatNotes({ seats: { unreadable: "the roster (sessions.json)" }, agents: [] });
  assert.match(noRoster[0].detail, /the roster \(sessions\.json\) could not be read/);
  assert.deepEqual(persistentSeatDrift({ seats: { unreadable: "the roster (sessions.json)" }, agents: [] }), [], "an unknown is not a finding to wake anyone for");
  assert.deepEqual(persistentSeatNotes({ seats: ["liaison"], agents: [] }), [], "the control: when both read, there is nothing to note");
});

test("4: the start flags are ceo's hand-start values, in one constant", () => {
  assert.deepEqual([...SEAT_START_FLAGS], ["--model", "sonnet", "--effort", "medium", "--dangerously-skip-permissions",
    "--disallowedTools", "AskUserQuestion"]);
});

/**
 * Does the roster mark `recipient` persistent: the tie between the messaging code and the seats the check covers.
 * @param recipient the messaging recipient's name
 * @param roster the path of the roster file
 */
function routesToACheckedSeat(recipient: string, roster: string): boolean {
  return persistentRoles(roster).includes(recipient);
}

test("5: the messaging recipient names a roster entry marked persistent", { skip: SKIP_FIXTURE }, () => {
  assert.ok(routesToACheckedSeat(RECIPIENT, roleBriefPath("sessions.json").absolute), `${RECIPIENT} must be a persistent seat in the roster, or the routing can go live before its seat exists`);
});

test("5: the tie fails when the recipient is not persistent (the control)", () => {
  const demoted = rosterFile("demoted.json", [{ name: "liaison", role: "liaison", brief: BRIEF }]);
  assert.equal(routesToACheckedSeat(RECIPIENT, demoted), false);
  assert.equal(routesToACheckedSeat("nobody", ROSTER), false);
});
