import assert from "node:assert/strict";
import { utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { observeIncidents } from "../incidents.ts";
import { readFleetRoster, readFleetState, readFleetDrift } from "../readers.ts";
import { MINUTE, NOW, iso, freshDirectory, mirrorWithDifference, observeHost, healthy, readersFor, mirrorOf } from "./readers-fixture.test.support.ts";

describe("readFleetState", () => {
  const stateFile = (content: unknown, writtenAt: number = NOW) => {
    const path = join(freshDirectory(), "fleet-watch-state.json");
    writeFileSync(path, typeof content === "string" ? content : JSON.stringify(content));
    utimesSync(path, writtenAt / 1000, writtenAt / 1000);
    return path;
  };

  test("is the state fleet-watch wrote and the time it wrote it, KEEPING ONLY THE WORKER'S NAME, never its address", () => {
    const path = stateFile({ "worker-a  host-a.example:8765": 1790750850944, "worker-b  host-b.example:8765": 1790750860000 }, NOW - 20 * MINUTE);
    const reading = readFleetState({ path });
    assert.deepEqual(reading.state, { "worker-a": 1790750850944, "worker-b": 1790750860000 });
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

describe("readFleetDrift", () => {
  const mirrorFile = (content: unknown) => {
    const path = join(freshDirectory(), "fleet-drift-mirror.json");
    writeFileSync(path, typeof content === "string" ? content : JSON.stringify(content));
    return path;
  };

  test("is the mirrored record cut to names: the box, the field, what it has and what the manifest wants, and nothing else crosses", () => {
    const path = mirrorFile(mirrorOf([["a11y-worker-5  192.0.2.55:8765", "Windows", "22631.6199", "26300.9711"], ["a11y-worker-2", "Worker code", null, "47dcd71db00697b3"]]));
    const reading = readFleetDrift({ path });
    assert.deepEqual(reading, { readAt: NOW - 5 * MINUTE, checkedAt: iso(NOW - 10 * MINUTE), firstSeenAt: iso(NOW - 3 * 60 * MINUTE), unreadable: false, reachable: 14, total: 15, carryLost: [],
      differences: [{ box: "a11y-worker-5", field: "Windows", has: "22631.6199", wants: "26300.9711", carried: false }, { box: "a11y-worker-2", field: "Worker code", has: null, wants: "47dcd71db00697b3", carried: false }] });
    assert.doesNotMatch(JSON.stringify(reading), /192\.0\.2|8765|a11y-worker-6/);
  });

  test("a manifest the check could not read is `unreadable`, without the reason (it may hold a path)", () => {
    const reading = readFleetDrift({ path: mirrorFile(mirrorOf([], { unreadable: "ENOENT /root/control/deploy-pins.json", firstSeenAt: iso(NOW - 60 * MINUTE) })) });
    assert.equal(reading.unreadable, true);
    assert.doesNotMatch(JSON.stringify(reading), /root|ENOENT/);
  });

  test("`carried` crosses as the box's own fact", () => {
    const carried = mirrorOf([["a11y-worker-5", "Windows", "1", "2"]]);
    carried.record.differences[0].carried = true;
    assert.equal(readFleetDrift({ path: mirrorFile(carried) }).differences[0].carried, true);
  });

  test("`carryLost` crosses as names: an address is cut", () => {
    const lost = mirrorOf([], { carryLost: ["a11y-worker-9  192.0.2.9:8765", "a11y-worker-4"], firstSeenAt: iso(NOW - 60 * MINUTE) });
    assert.deepEqual(readFleetDrift({ path: mirrorFile(lost) }).carryLost, ["a11y-worker-9", "a11y-worker-4"]);
    assert.deepEqual(readFleetDrift({ path: mirrorFile(mirrorOf([])) }).carryLost, []);
  });

});

describe("readFleetDrift: a record that is not whole is not a reading", () => {
  const mirrorFile = (content: unknown) => {
    const path = join(freshDirectory(), "fleet-drift-mirror.json");
    writeFileSync(path, typeof content === "string" ? content : JSON.stringify(content));
    return path;
  };

  const MALFORMED: [string, Record<string, unknown>][] = [
    ["carryLost is a string", { carryLost: "corrupt" }], ["carryLost is missing", { carryLost: undefined }], ["carryLost holds a non-name", { carryLost: ["a11y-worker-9", 7] }],
    ["unreadable is missing", { unreadable: undefined }], ["unreadable is a boolean", { unreadable: true }], ["unreadable is an object", { unreadable: { code: "ENOENT" } }],
    ["reachable is missing", { reachable: undefined }], ["reachable is a string", { reachable: "14" }], ["reachable is negative", { reachable: -1 }], ["reachable is fractional", { reachable: 1.5 }],
    ["total is missing", { total: undefined }], ["total is null", { total: null }],
    ["firstSeenAt is missing", { firstSeenAt: undefined }], ["firstSeenAt is a number", { firstSeenAt: 12 }],
    ["checkedAt is a number", { checkedAt: NOW }],
  ];
  for (const [what, change] of MALFORMED) {
    test(`a record where ${what} is not a reading: the reader throws, and the source is cannot-ask with no event (never a clear)`, async () => {
      const path = mirrorFile(mirrorOf([], change));
      assert.throws(() => readFleetDrift({ path }), /a mirrored drift record was expected/);
      const { readers } = readersFor({ github: healthy(), fleetDriftPath: path });
      const seen = await observeIncidents({ now: () => NOW, readers, log: () => {} });
      assert.deepEqual(seen.cannotAsk.map(({ source }) => source), ["incident:fleet-drift"]);
      assert.equal(seen.events.some((event) => event.key === "incident:fleet-drift"), false);
    });
  }

  test("a difference whose `has` or `carried` is mistyped is not a reading either", () => {
    for (const change of [{ has: 12 }, { has: undefined }, { carried: "yes" }, { carried: undefined }]) {
      const record = mirrorWithDifference(change);
      assert.throws(() => readFleetDrift({ path: mirrorFile(record) }), /not a box, a field and what the manifest wants/, JSON.stringify(change));
    }
  });

  test("NEGATIVE CONTROL: the valid shapes still read (a quiet record, a failing one, a lost one)", () => {
    for (const record of [mirrorOf([]), mirrorOf([["a11y-worker-5", "Windows", null, "2"]]), mirrorOf([], { carryLost: ["a11y-worker-9"], firstSeenAt: iso(NOW - 60 * MINUTE) }), mirrorOf([], { unreadable: "no pins", firstSeenAt: iso(NOW - 60 * MINUTE) })]) {
      assert.doesNotThrow(() => readFleetDrift({ path: mirrorFile(record) }));
    }
  });

  test("a difference with no box name is not a reading", () => {
    for (const box of ["", "   "]) assert.throws(() => readFleetDrift({ path: mirrorFile(mirrorOf([[box, "Windows", "1", "2"]])) }), /not a box, a field and what the manifest wants/);
  });

  test("a missing mirror, a record the hourly check never wrote (`{}`), and a file that is not a mirror each throw: could not ask is not all clear", () => {
    assert.throws(() => readFleetDrift({ path: join(freshDirectory(), "absent.json") }), /ENOENT/);
    assert.throws(() => readFleetDrift({ path: mirrorFile({ readAt: NOW, record: {} }) }), /a mirrored drift record was expected/);
    assert.throws(() => readFleetDrift({ path: mirrorFile("not json at all") }), SyntaxError);
    assert.throws(() => readFleetDrift({ path: mirrorFile(mirrorOf([], { differences: [{ box: "a11y-worker-5" }] })) }), /not a box, a field and what the manifest wants/);
  });

  test("through the source: a difference is one open incident:fleet-drift, a quiet record is its clear, and a mirror 3 hours old is cannot-ask", async () => {
    const drifting = mirrorFile(mirrorOf([["a11y-worker-5", "Windows", "22631.6199", "26300.9711"]]));
    const open = await observeIncidents({ now: () => NOW, readers: readersFor({ github: healthy(), fleetDriftPath: drifting }).readers, log: () => {} });
    assert.deepEqual(open.events.filter((event) => event.key === "incident:fleet-drift").map((event) => event.resolved), [false]);
    const quiet = await observeIncidents({ now: () => NOW, readers: readersFor({ github: healthy(), fleetDriftPath: mirrorFile(mirrorOf([])) }).readers, log: () => {} });
    assert.deepEqual(quiet.events.filter((event) => event.key === "incident:fleet-drift").map((event) => event.resolved), [true]);
    const stale = await observeIncidents({ now: () => NOW, readers: readersFor({ github: healthy(), fleetDriftPath: mirrorFile(mirrorOf([], {}, NOW - 3 * 60 * MINUTE)) }).readers, log: () => {} });
    assert.deepEqual(stale.cannotAsk.map(({ source }) => source), ["incident:fleet-drift"]);
    assert.equal(stale.events.some((event) => event.key === "incident:fleet-drift"), false);
  });
});

describe("readFleetRoster: who fleet-watch last saw answer, by name, from the two files it writes", () => {
  function fleetFiles(workers: Record<string, number>, notReady: Record<string, number> = {}, { wroteAt = NOW - 10 * MINUTE, stateWroteAt = wroteAt }: { wroteAt?: number; stateWroteAt?: number; } = {}) {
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
  const ROSTER = { "worker-a": 0, "worker-b": 0, "worker-c": 0, "worker-d": 3 * 60 * MINUTE };

  test("up is who answered the last poll and is not in the non-ready state; down is the rest of the roster, the box that stopped answering included", () => {
    const files = fleetFiles(ROSTER, { "worker-b": NOW - 30 * MINUTE });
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
    const files = fleetFiles({ "worker-a  host-a.example:8765": 0, "worker-b  host-b.example:8765": 0 }, { "worker-b  host-b.example:8765": NOW - MINUTE });
    const reading = readFleetRoster({ ...files, now: NOW });
    assert.deepEqual([reading.up, reading.down], [["worker-a"], ["worker-b"]]);
    assert.doesNotMatch(JSON.stringify(reading), /example|8765/);
  });

  test("a watcher that stopped is not a reading: EITHER file older than the limit throws, and one file inside it does not rescue the other", () => {
    const old = NOW - 3 * 60 * MINUTE;
    for (const times of [{ wroteAt: old }, { wroteAt: NOW - MINUTE, stateWroteAt: old }]) {
      assert.throws(() => readFleetRoster({ ...fleetFiles(ROSTER, {}, times), now: NOW }), /fleet-watch last wrote its state \d+ minutes ago/);
    }
    assert.doesNotThrow(() => readFleetRoster({ ...fleetFiles(ROSTER, {}, { wroteAt: NOW - 120 * MINUTE }), now: NOW }), "POSITIVE CONTROL: inside the limit it reads");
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
