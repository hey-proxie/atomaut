import assert from "node:assert/strict";
import { utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";

import { observeIncidents } from "../incidents.ts";
import type { FleetFilesOptions } from "./fleet-roster.test.types.ts";
import { readFleetRoster, readFleetState } from "./fleet-roster.ts";
import { freshDirectory, healthy, MINUTE, NOW, observeHost, readersFor } from "./readers-fixture.test.support.ts";

const stateFile = (content: unknown, writtenAt: number = NOW) => {
  const path = join(freshDirectory(), "fleet-watch-state.json");
  writeFileSync(path, typeof content === "string" ? content : JSON.stringify(content));
  utimesSync(path, writtenAt / 1000, writtenAt / 1000);
  return path;
};

function fleetFiles(workers: Record<string, number>, { notReady = {}, wroteAt = NOW - 10 * MINUTE, stateWroteAt = wroteAt }: FleetFilesOptions = {}) {
  const directory = freshDirectory();
  const statePath = join(directory, "fleet-watch-state.json");
  const capturesPath = join(directory, "fleet-captures-state.json");
  writeFileSync(statePath, JSON.stringify(notReady));
  utimesSync(statePath, stateWroteAt / 1000, stateWroteAt / 1000);
  const seen = Object.fromEntries(Object.entries(workers).map(([name, behind]) => [name, { captures: 0, seenAt: wroteAt - behind, lastRoseAt: null, rises: [] }]));
  writeFileSync(capturesPath, JSON.stringify({ since: wroteAt - 1000 * MINUTE, workers: seen }));
  utimesSync(capturesPath, wroteAt / 1000, wroteAt / 1000);
  return { statePath, capturesPath };
}

describe("readFleetState", () => {

  test("is the state fleet-watch wrote and the time it wrote it, KEEPING ONLY THE WORKER'S NAME, never its address", () => {
    const path = stateFile({ "worker-a  host-a.example:8765": 1_790_750_850_944, "worker-b  host-b.example:8765": 1_790_750_860_000 }, NOW - 20 * MINUTE);
    const reading = readFleetState({ path });
    assert.deepEqual(reading.state, { "worker-a": 1_790_750_850_944, "worker-b": 1_790_750_860_000 });
    assert.equal(reading.writtenAt, NOW - 20 * MINUTE);
    assert.doesNotMatch(JSON.stringify(reading), /example|8765/);
  });

  test("a missing file and a file that is not an object both throw (fleet-watch's own reader calls them empty, which would be a false all-clear here)", () => {
    assert.throws(() => readFleetState({ path: join(freshDirectory(), "absent.json") }), /ENOENT/);
    assert.throws(() => readFleetState({ path: stateFile("[1, 2]") }), /an object of worker to time/);
    assert.throws(() => readFleetState({ path: stateFile("not json at all") }), SyntaxError);
  });

  test("through the source: a worker not ready for 11 minutes is one incident:fleet-down, 9 minutes is none, and a file 3 hours old is cannot-ask", async () => {
    for (const [minutes, expected] of [[9, 0], [11, 1]]) {
      const { events } = await observeHost({ github: healthy(), fleetStatePath: stateFile({ "worker-a  host-a.example:8765": NOW - minutes * MINUTE }) });
      assert.equal(events.filter((event) => event.key === "incident:fleet-down" && event.resolved === false).length, expected, `${minutes} minutes`);
    }
    const stale = stateFile({ "worker-a  host-a.example:8765": NOW - 5 * 60 * MINUTE }, NOW - 3 * 60 * MINUTE);
    const { readers } = readersFor({ github: healthy(), fleetStatePath: stale });
    const result = await observeIncidents({ now: () => NOW, config: { fleetStateMaxAgeMs: 130 * MINUTE }, readers, log: () => {} });
    assert.deepEqual(result.cannotAsk.map(({ source }) => source), ["incident:fleet-down"]);
  });
});

describe("readFleetRoster: who fleet-watch last saw answer, by name, from the two files it writes", () => {
  const ROSTER = { "worker-a": 0, "worker-b": 0, "worker-c": 0, "worker-d": 3 * 60 * MINUTE };

  test("up is who answered the last poll and is not in the non-ready state; down is the rest of the roster, the box that stopped answering included", () => {
    const files = fleetFiles(ROSTER, { notReady: { "worker-b": NOW - 30 * MINUTE } });
    const reading = readFleetRoster({ ...files, now: NOW });
    assert.deepEqual(reading.up, ["worker-a", "worker-c"]);
    assert.deepEqual(reading.down, ["worker-b", "worker-d"]);
    assert.equal(reading.polledAt, NOW - 10 * MINUTE);
  });

  test("POSITIVE CONTROL: a fleet that has ALL stopped answering is all down; 'the newest stamp' would have called the last to answer up", () => {
    const files = fleetFiles({ "worker-a": 5 * 60 * MINUTE, "worker-b": 6 * 60 * MINUTE });
    const reading = readFleetRoster({ ...files, now: NOW });
    assert.deepEqual(reading.up, []);
    assert.deepEqual(reading.down, ["worker-a", "worker-b"]);
  });

  test("a healthy fleet has an EMPTY non-ready file and is all up: the file that cannot say who is up is not what up is read from", () => {
    const reading = readFleetRoster({ ...fleetFiles({ "worker-a": 0, "worker-b": 0 }), now: NOW });
    assert.deepEqual([reading.up, reading.down], [["worker-a", "worker-b"], []]);
  });

  test("KEEPS ONLY THE NAME, whichever file names a worker by `<name>  <host>:<port>`", () => {
    const files = fleetFiles({ "worker-a  host-a.example:8765": 0, "worker-b  host-b.example:8765": 0 }, { notReady: { "worker-b  host-b.example:8765": NOW - MINUTE } });
    const reading = readFleetRoster({ ...files, now: NOW });
    assert.deepEqual([reading.up, reading.down], [["worker-a"], ["worker-b"]]);
    assert.doesNotMatch(JSON.stringify(reading), /example|8765/);
  });

  test("a watcher that stopped is not a reading: EITHER file older than the limit throws, and one file inside it does not rescue the other", () => {
    const old = NOW - 3 * 60 * MINUTE;
    for (const times of [{ wroteAt: old }, { wroteAt: NOW - MINUTE, stateWroteAt: old }]) {
      assert.throws(() => readFleetRoster({ ...fleetFiles(ROSTER, times), now: NOW }), /fleet-watch last wrote its state \d+ minutes ago/);
    }
    assert.doesNotThrow(() => readFleetRoster({ ...fleetFiles(ROSTER, { wroteAt: NOW - 120 * MINUTE }), now: NOW }), "POSITIVE CONTROL: inside the limit it reads");
  });

  test("a missing file, a roster nobody is on and a worker with no stamp all THROW: none is 'nothing is down'", () => {
    const files = fleetFiles(ROSTER);
    assert.throws(() => readFleetRoster({ statePath: join(freshDirectory(), "absent.json"), capturesPath: files.capturesPath, now: NOW }), /ENOENT/);
    assert.throws(() => readFleetRoster({ statePath: files.statePath, capturesPath: join(freshDirectory(), "absent.json"), now: NOW }), /ENOENT/);
    assert.throws(() => readFleetRoster({ ...fleetFiles({}), now: NOW }), /names no worker/);
    writeFileSync(files.capturesPath, JSON.stringify({ workers: { "worker-a": {} } }));
    assert.throws(() => readFleetRoster({ ...files, now: NOW }), /worker-a has no numeric seenAt/);
    writeFileSync(files.capturesPath, "[]");
    assert.throws(() => readFleetRoster({ ...files, now: NOW }), /a `workers` object was expected/);
  });
});
