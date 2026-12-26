// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- herdr is an injected `run` (or a stub on PATH for the one process-level case) and the roster is a fixture file, so nothing here reaches gh
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { absentSeats } from "../../agents/herdr-agents.ts";
import type { HerdrRun } from "../../agents/herdr-agents.types.ts";
import { persistentRoles, roleBriefPath } from "../../project/project-roles.ts";
import { startAbsentSeats, SEAT_START_FLAGS, seatFirstPrompt } from "../../wake/release-line-and-seats.ts";
import { persistentSeatDrift, driftReport } from "../../host-units.ts";
import { persistentSeatNotes } from "../../host-units/gh-wrapper-and-notes.ts";
import { RECIPIENT } from "../../messaging/converse.ts";
import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { trackedTopLevelDirectories } from "../../specs/region-paths.ts";

const scratch = temporaryDirectoryForFile("seat-3539-");

const BRIEF = ".agent-org/roles/liaison.md";
const CHECKOUT = "/srv/project-checkout";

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

function assertPresentSeatGetsNoWrite(status: string): void {
  const herdr = fakeHerdr([...STANDING, ["liaison", status]]);
  assert.deepEqual(start(herdr.run), [], status);
  assert.deepEqual(herdr.writes(), [], `${status}: no create, no start, no prompt, no clear`);
}

/**
 * A herdr that remembers: `workspace list` answers what was created, so the read-back is a real one.
 * @param labels the workspaces and their statuses that herdr lists at the start
 * @param options how the fake herdr answers an agent start
 * @param options.refuseStart whether starting an agent throws
 */
function fakeHerdr(labels: [string, string][], { refuseStart = false } = {}) {
  const calls: string[][] = [];
  const live = new Map(labels);
  const opened = new Map<string, string>();
  const run = (arguments_: string[]): string => {
    calls.push(arguments_);
    const [group, verb] = [arguments_[2], arguments_[3]];
    if (group === "workspace" && verb === "list") {
      return JSON.stringify({ result: { workspaces: [...live].map(([label, agent_status]) => ({ label, agent_status })) } });
    }
    if (group === "workspace" && verb === "create") return createdWorkspace(arguments_, live, opened);
    if (group === "workspace" && verb === "close") {
      live.delete(opened.get(arguments_[4]) ?? "");
      return "{}";
    }
    if (group === "agent" && verb === "start") {
      if (refuseStart) throw new Error("herdr: refused to start");
      return startedAgent(arguments_, live);
    }
    throw new Error(`unexpected herdr call ${arguments_.join(" ")}`);
  };
  const writes = () => calls.filter((c) => !(c[2] === "workspace" && c[3] === "list"));
  const of = (group: string, verb: string) => calls.filter((c) => c[2] === group && c[3] === verb);
  return { run, calls, writes, of };
}

function createdWorkspace(arguments_: string[], live: Map<string, string>, opened: Map<string, string>): string {
  const label = arguments_[arguments_.indexOf("--label") + 1];
  const id = `w${opened.size + 100}`;
  opened.set(id, label);
  live.set(label, "unknown");
  return JSON.stringify({ result: { workspace: { workspace_id: id }, root_pane: { pane_id: `${id}:p1` } } });
}

function startedAgent(arguments_: string[], live: Map<string, string>): string {
  live.set(arguments_[4], "idle");
  return "{}";
}

const start = (run: HerdrRun, sessionsPath: string | URL = ROSTER) =>
  startAbsentSeats({ run, env: {}, checkout: CHECKOUT, sessionsPath });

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
  const noRoster = persistentSeatNotes({ seats: null, agents: [] });
  assert.match(noRoster[0].detail, /the roster \(sessions\.json\) could not be read/);
  assert.deepEqual(persistentSeatDrift({ seats: null, agents: [] }), [], "an unknown is not a finding to wake anyone for");
  assert.deepEqual(persistentSeatNotes({ seats: ["liaison"], agents: [] }), [], "the control: when both read, there is nothing to note");
});

test("3: an absent seat gets exactly one workspace create and one agent start, with the label, the checkout and the brief", () => {
  const herdr = fakeHerdr(STANDING);
  const lines = start(herdr.run);
  assert.equal(herdr.of("workspace", "create").length, 1);
  assert.equal(herdr.of("agent", "start").length, 1);
  const create = herdr.of("workspace", "create")[0];
  assert.equal(create[create.indexOf("--label") + 1], "liaison");
  assert.equal(create[create.indexOf("--cwd") + 1], CHECKOUT);
  const startCall = herdr.of("agent", "start")[0];
  assert.equal(startCall[4], "liaison");
  assert.deepEqual(startCall.slice(startCall.indexOf("--") + 1), [seatFirstPrompt("liaison", BRIEF), ...SEAT_START_FLAGS]);
  assert.ok(seatFirstPrompt("liaison", BRIEF).includes(BRIEF));
  assert.match(lines.join("\n"), /SEAT STARTED liaison .* herdr lists it/, "read back: the seat is listed");
  assert.deepEqual(start(herdr.run), [], "the next tick finds it present and says nothing");
});

test("3: a present seat gets no write at all, in ANY status", () => {
  for (const status of ["idle", "working", "blocked", "unknown", "done"]) assertPresentSeatGetsNoWrite(status);
});

test("3: a start herdr refuses is a line that repeats next tick, and the workspace it opened is closed", () => {
  const herdr = fakeHerdr(STANDING, { refuseStart: true });
  const first = start(herdr.run);
  assert.match(first.join("\n"), /SEAT NOT STARTED liaison: herdr refused to start it/);
  assert.equal(herdr.of("workspace", "close").length, 1, "nothing half-open: the workspace created and not started is closed");
  assert.deepEqual(herdr.of("agent", "start").length, 1);
  const second = start(herdr.run);
  assert.match(second.join("\n"), /SEAT NOT STARTED liaison/, "the line repeats, which is what lets the gate offer it");
  assert.equal(herdr.of("workspace", "create").length, 2, "and the next tick tries once more, never two at once");
});

/** A herdr that cannot be asked: every call throws. */
const dead = (): string => { throw new Error("herdr down"); };

test("3: nothing is started when the tick cannot tell", () => {
  const partial = fakeHerdr([["worker-capture", "working"]]);
  assert.match(start(partial.run).join("\n"), /SEATS NOT STARTED: liaison .* may be partial/);
  assert.deepEqual(partial.writes(), [], "a listing without the standing panes may be partial: a start could be a second seat");
  assert.match(start(dead).join("\n"), /SEATS NOT CHECKED: herdr could not be asked/);
  const rosterless = fakeHerdr(STANDING);
  assert.match(start(rosterless.run, join(scratch, "no-such-roster.json")).join("\n"), /SEATS NOT CHECKED: the roster could not be read/);
  assert.deepEqual(rosterless.writes(), []);
});

test("3: a non-persistent role absent from the listing is never started", () => {
  const herdr = fakeHerdr([...STANDING, ["liaison", "idle"]]);
  start(herdr.run);
  assert.deepEqual(herdr.writes(), [], "worker-capture and reviewer-3539 are absent from this listing and are no seat's business");
});

test("3: a seat that appears between the two readings is present, and nothing is written", () => {
  const herdr = fakeHerdr(STANDING);
  let lists = 0;
  const appears = (arguments_: string[]): string => {
    if (arguments_[2] === "workspace" && arguments_[3] === "list" && ++lists === 2) herdr.run(["--session", "org", "workspace", "create", "--label", "liaison"]);
    return herdr.run(arguments_);
  };
  const lines = start(appears);
  assert.match(lines.join("\n"), /SEAT NOT STARTED liaison: herdr lists it on a second reading/);
  assert.equal(herdr.of("agent", "start").length, 0, "the seat that appeared is not given a second agent");
  const unconfirmed = fakeHerdr(STANDING);
  let reads = 0;
  const failsSecond = (arguments_: string[]): string => { if (arguments_[2] === "workspace" && arguments_[3] === "list" && ++reads === 2) throw new Error("herdr down"); return unconfirmed.run(arguments_); };
  assert.match(start(failsSecond).join("\n"), /could not be confirmed at the moment of the start/);
  assert.deepEqual(unconfirmed.writes(), [], "the control: with no second reading there is no write");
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
