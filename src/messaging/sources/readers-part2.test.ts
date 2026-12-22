/**
 * Split out of `src/messaging/sources/readers.test.ts` (part 2) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, afterEach, describe, test } from "node:test";
import { createFakeProvider } from "../fake-provider.ts";
import { createLedger } from "../ledger.ts";
import { HOST_SOURCES, assertReadOnlyGh, createGhReader, main, runWatch } from "../watch.ts";
import { COMPLETION_FILE, writeCompletion } from "../../lib/tick-completion.ts";
import { observeIncidents } from "./incidents.ts";
import { readFleetDrift, readFleetRoster, readLastTick } from "./readers.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";

import {
  MINUTE, NOW, REPO, freshDirectory, healthy, iso, linesLoggedByWatch, mirrorOf,
  mirrorWithDifference, readersFor, scratch, stateFileAged, waitingRow,
} from "./readers.test.support.ts";

after(() => rmSync(scratch, { recursive: true, force: true }));

afterEach(() => forgetActivation());

describe("readFleetDrift: a record that is not whole is not a reading", () => {
  const mirrorFile = (/** @type {unknown} */ content: unknown) => {
    const path = join(freshDirectory(), "fleet-drift-mirror.json");
    writeFileSync(path, typeof content === "string" ? content : JSON.stringify(content));
    return path;
  };

  // Every field the reading depends on, missing or mistyped: a default (a count of 0, a list of none) would read as a clean fleet and clear an open incident.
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

describe("the read-only gh allowlist covers `gh api`", () => {
  const READS = [
    "repos/example/project/pulls?state=closed&base=main&sort=updated&direction=desc&per_page=30",
    "repos/example/project/issues?labels=ready&state=open&per_page=100",
    "repos/example/project/issues?labels=incident&state=open&per_page=100",
    "repos/example/project/issues/3500/comments?per_page=100&page=2",
    "repos/example/project/actions/runs?status=completed&per_page=20",
    "repos/example/project/actions/workflows/trunk.yml/runs?branch=main&per_page=20",
    "repos/example/project/actions/runs/37018902747/jobs?per_page=100",
    "repos/example/project/check-runs/5002/annotations?per_page=100",
  ];

  test("every path the readers use is allowed", () => {
    for (const path of READS) assert.doesNotThrow(() => assertReadOnlyGh(["api", path]), path);
  });

  test("a method flag, a field, an input, another path and another verb are each refused", () => {
    const path = READS[0];
    for (const argv of [["api", path, "-X", "POST"], ["api", "-X", "DELETE", path], ["api", path, "-f", "state=closed"], ["api", path, "--input", "x.json"],
      ["api", "repos/example/project/issues/1/labels"], ["api", "repos/example/project/issues/1/comments/2"], ["api", "repos/example/project/git/refs"], ["api", "user"], ["api", "graphql"], ["api", "repos/example/project/pulls/1/merge"]]) {
      assert.throws(() => assertReadOnlyGh(argv), /reads only/, argv.join(" "));
    }
  });

  // A11-160, step 8: the reader's `api` is the code host's `restGetAsync`. What GitHub's `gh api <path>` is (the argument list, the parsing) is held beside the operation (`plugins/github/rows/messaging-rows.test.ts`); here the
  // reader returns the code host's document, and the allowlist is the reader's own guard on the `run` the operation is handed.
  test("the real reader's `api` asks the code host for the document at the path and returns it", async () => {
    const host = createFakeCodeHost();
    host.rowsWorld.reports.messaging.rest.set(READS[3], { workflow_runs: [] });
    const watched: string[] = [];
    const asked = host.rows!.restGetAsync;
    host.rows!.restGetAsync = (request) => { watched.push(request.path); return asked(request); };
    substituteCodeHost(host);
    assert.deepEqual(await createGhReader().api(READS[3]), { workflow_runs: [] });
    assert.deepEqual(watched, [READS[3]]);
    host.rowsWorld.failures.set("restGetAsync", new Error("HTTP 502"));
    await assert.rejects(createGhReader().api(READS[3]), /HTTP 502/, "CONTROL: a refused read is thrown, never an empty document");
  });

  test("the real reader's `api` refuses a path that writes before anything is run: the allowlist is a guard on the `run` the operation is handed", async () => {
    const host = createFakeCodeHost();
    substituteCodeHost({ ...host, rows: { ...host.rows!, restGetAsync: async ({ path, run }) => JSON.parse(await run(["api", path])) } });
    const commands: string[][] = [];
    const reader = createGhReader({ run: async (argv) => { commands.push([...argv]); return '{"workflow_runs": []}'; } });
    assert.deepEqual(await reader.api(READS[3]), { workflow_runs: [] });
    assert.deepEqual(commands, [["api", READS[3]]], "POSITIVE CONTROL: a read the allowlist admits is run");
    await assert.rejects(reader.api("repos/example/project/issues/1/labels"), /reads only/);
    assert.equal(commands.length, 1, "and the write was refused before `run` was asked");
  });
});

describe("what one run costs and what `main` does with the readers", () => {
  test("DONE-WHEN 4: a run with nothing failing makes TWO gh api calls on the core pool, one per reader that asks GitHub (A11-503: no stall sample or last-merge read)", async () => {
    const github = healthy({ waiting: [waitingRow(1)] });
    const { readers } = readersFor({ github });
    const provider = createFakeProvider();
    const ledger = createLedger({ path: join(freshDirectory(), "ledger.jsonl"), now: () => NOW });
    await runWatch({ github: {}, provider, ledger, now: () => NOW, repo: REPO, readers, summary: { at: "08:00", timezone: "Europe/London" }, sources: HOST_SOURCES });
    assert.deepEqual(github.calls.map((path) => path.replace(/\?.*$/, "").replace(/^repos\/example\/project\//, "")), [
      "actions/workflows/trunk.yml/runs", "actions/runs",
    ]);
  });

  test("fleet-watch runs HOURLY, so a state file 59 minutes old is a reading and one 3 hours old is cannot-ask (the margin lives in watch.ts)", async () => {
    for (const [ageMinutes, expectedCannotAsk] of [[59, 0], [180, 1]]) {
      const logged = await linesLoggedByWatch(stateFileAged(ageMinutes));
      assert.equal(logged.filter((line) => /cannot-ask incident:fleet-down/.test(line)).length, expectedCannotAsk, `${ageMinutes} minutes old`);
    }
  });

  test("runWatch without readers does not ask the host sources, and with them it does (and a missing reader is cannot-ask, not a crash)", async () => {
    const ask = async (readers: any) => {
      const logged: string[] = /** @type {string[]} */ ([]);
      const reads = { issuesLabelled: async () => [], issueComments: async () => [], mergedPullsSince: async () => [], redPulls: async () => [] };
      const ledger = createLedger({ path: join(freshDirectory(), "ledger.jsonl"), now: () => NOW });
      const result = await runWatch({ github: reads, provider: createFakeProvider(), ledger, now: () => NOW, repo: REPO, readers, summary: { at: "23:59", timezone: "UTC" }, log: (line) => logged.push(line) });
      return { logged, result };
    };
    assert.deepEqual((await ask(undefined)).logged, []);
    const partial = await ask({});
    assert.deepEqual(partial.result.failures, []);
    assert.ok(partial.logged.some((line) => /cannot-ask incident:trunk-red: .*no reader named `readTrunkRuns`/.test(line)), partial.logged.join("\n"));
    assert.equal(partial.logged.some((line) => /stall/.test(line)), false, "A11-503: no stall source is asked");
  });

  test("`main` hands a real host's readers to the run only when it builds its own reader, so an injected one never reaches systemd or herdr", async () => {
    const root = mkdtempSync(join(scratch, "root-"));
    mkdirSync(join(root, ".agent-org"));
    writeFileSync(join(root, ".agent-org", "project.json"), JSON.stringify({
      tracker: [{ key: "", repo: REPO }], messaging: { provider: "telegram", tokenFile: "~/.config/agent-org/t", chairmanFile: "~/.config/agent-org/c" },
    }));
    const err: string[] = /** @type {string[]} */ ([]);
    const reads = { issuesLabelled: async () => [], issueComments: async () => [], mergedPullsSince: async () => [], redPulls: async () => [] };
    const code = await main({ root, home: freshDirectory(), env: { GH_CONFIG_DIR: "/x/gh" }, github: reads, now: () => NOW, providers: { telegram: () => createFakeProvider() }, out: () => {}, err: (line) => err.push(line) });
    assert.equal(code, 0);
    assert.deepEqual(err.filter((line) => /cannot-ask|work-tick unit/.test(line)), []);
    const asked: string[] = /** @type {string[]} */ ([]);
    await main({ root, home: freshDirectory(), env: { GH_CONFIG_DIR: "/x/gh" }, github: reads, readers: {}, now: () => NOW, providers: { telegram: () => createFakeProvider() }, out: () => {}, err: (line) => asked.push(line) });
    assert.ok(asked.some((line) => /cannot-ask incident:trunk-red/.test(line)), "POSITIVE CONTROL: with readers handed over the host sources ARE asked");
  });
});

// ---- the liaison's checked facts (a11ign/a11ign#3420)
describe("readFleetRoster: who fleet-watch last saw answer, by name, from the two files it writes", () => {
  /**
   * Both files, written at `wroteAt`. `workers` is name -> how long before the write the worker last ANSWERED (0 = the last poll); `notReady` is the state file.
   * @param workers @param {Record<string, number>} [notReady] @param {{ wroteAt?: number, stateWroteAt?: number }} [times]
   */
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

describe("readLastTick: when the gate last COMPLETED a tick", () => {
  test("is the record's time, and no record is a throw naming that no tick is known to have completed", () => {
    const path = join(freshDirectory(), COMPLETION_FILE);
    writeCompletion(path, { at: NOW - 4 * MINUTE, exit: 0 });
    assert.deepEqual(readLastTick({ recordPath: path }), { at: NOW - 4 * MINUTE });
    assert.throws(() => readLastTick({ recordPath: join(freshDirectory(), COMPLETION_FILE) }), /no tick is known to have completed/);
  });
});
