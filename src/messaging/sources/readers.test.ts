// @ts-check
// THE REAL READERS, AGAINST RECORDED OUTPUT (a11ign/a11ign#3008, row 5b of 13). Each of the seven is handed what GitHub's REST API (the fake code host's world, which holds
// the documents a case seeds: A11-160, step 9), `systemctl show` or a file held when it was recorded and must give the value its source expects; each is also handed a failing call and must THROW, which is what the source
// turns into `cannot-ask`. The done-whens run through the real core and the in-memory provider on a clock the test owns.
//
// POSITIVE CONTROLS, because "no event" is what a source that never fires reports too: a green `main`, a single idle sample and an idle fleet with an
// EMPTY queue each sit beside the fixture that differs in one field and DOES produce an event.
//
// The recordings are trimmed to the fields a reader uses. They were taken from the live API on 2026-10-02 (shapes only: every name, number and
// host below is invented, and no private address is in this file).

import assert from "node:assert/strict";
import { rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, afterEach, describe, test } from "node:test";

import { assertReadOnlyGh } from "../watch.ts";
import { COMPLETION_FILE, writeCompletion } from "../../lib/tick-completion.ts";
import { ciPermissionEvents, observeIncidents } from "./incidents.ts";
import {
  SYSTEMD_PROPERTIES, readCiRuns, readEpisodeStart, readFixRow, readFleetDrift, readFleetState,
  readGateUnit, readLastMerge, readTrunkRuns, readWaitingRows,
} from "./readers.ts";
import { forgetActivation } from "../../plugins/active.ts";
import {
  CI_RUNS, DOWN, INCIDENTS, KEY, MINUTE, NOW, PULLS, REPO, TRUNK_RUNS, WAITING, annotationsPath,
  assertRedMainMessages, closedPulls, commentOf, commentsPath, failingGithub, fakeGithub,
  fixRowIssue, freshDirectory, healthy, iso, jobsPath, mirrorOf, observeHost, readersFor,
  scratch, seconds, systemdShow, trunkRun, waitingRow,
} from "./readers.test.support.ts";

after(() => rmSync(scratch, { recursive: true, force: true }));
afterEach(() => forgetActivation());

// ---- recordings

// ---- readLastMerge

describe("readLastMerge", () => {
  test("is the newest merged_at, ignoring a closed-unmerged pull request that was updated more recently", async () => {
    const github = fakeGithub({ [PULLS]: closedPulls(null, "2026-10-02T09:00:00Z", "2026-10-02T11:30:00Z", "2026-10-01T08:00:00Z") });
    assert.equal(await readLastMerge({ github, repo: REPO }), Date.parse("2026-10-02T11:30:00Z"));
    assert.match(github.calls[0], /^repos\/example\/project\/pulls\?state=closed&base=main&sort=updated&direction=desc&per_page=30$/);
  });

  test("a failing call throws, and so does a window with no merge in it (no merge time is not 'a very old merge')", async () => {
    await assert.rejects(readLastMerge({ github: failingGithub(), repo: REPO }), /502/);
    await assert.rejects(readLastMerge({ github: fakeGithub({ [PULLS]: closedPulls(null, null) }), repo: REPO }), /no merge time is known/);
    await assert.rejects(readLastMerge({ github: fakeGithub({ [PULLS]: { message: "Not Found" } }), repo: REPO }), /array was expected/);
  });
});

// ---- readWaitingRows

describe("readWaitingRows (the `ready` placeholder's count)", () => {
  test("a ready row with no hold is waiting; a held, blocked or answer-awaiting row and a pull request are not", async () => {
    const github = healthy({ waiting: [
      waitingRow(1), waitingRow(2, ["ready", "blocked"]), waitingRow(3, ["ready", "hold:worker-9"]), waitingRow(4, ["ready", "answer:ceo"]), { ...waitingRow(5), pull_request: {} }, waitingRow(6, ["ready", "hold"]),
    ] });
    assert.deepEqual(await readWaitingRows({ github, repo: REPO }), [{ number: 1 }], "only row 1, the positive control, is waiting");
  });

  test("a failing call throws, and so does an answer that is not a list (no rows read is not 'none waiting')", async () => {
    await assert.rejects(readWaitingRows({ github: failingGithub(), repo: REPO }), /502/);
    await assert.rejects(readWaitingRows({ github: fakeGithub({ [WAITING]: { message: "Not Found" } }), repo: REPO }), /array was expected/);
  });
});

// ---- readTrunkRuns

describe("readTrunkRuns", () => {
  test("is the workflow's runs on main, as the source reads them", async () => {
    const runs = [trunkRun({ id: 2, conclusion: "failure" }), trunkRun({ id: 1 })];
    const github = fakeGithub({ [TRUNK_RUNS]: { total_count: 2, workflow_runs: runs } });
    assert.deepEqual(await readTrunkRuns({ github, repo: REPO }), runs);
    assert.equal(github.calls.length, 1);
  });

  test("a failing call and a body with no runs both throw", async () => {
    await assert.rejects(readTrunkRuns({ github: failingGithub(), repo: REPO }), /502/);
    await assert.rejects(readTrunkRuns({ github: fakeGithub({ [TRUNK_RUNS]: { message: "Not Found" } }), repo: REPO }), /array was expected/);
  });

  test("DONE-WHEN 2 through the real core: a red main at 29 minutes sends nothing and at 31 sends ONE, and a green main sends nothing", async () => {
    const redSince = NOW - 30 * MINUTE;
    const red = [trunkRun({ id: 5, conclusion: "failure", updated_at: iso(redSince) }), trunkRun({ id: 4, updated_at: iso(redSince - 20 * MINUTE) })];
    for (const [minutes, trunk, expected] of /** @type {[number, unknown[], number][]} */ ([[29, red, 0], [31, red, 1], [31, [trunkRun({ id: 6, updated_at: iso(redSince) })], 0]])) {
      await assertRedMainMessages({ redSince, minutes, trunk, expected });
    }
  });
});

// ---- readCiRuns

describe("readCiRuns", () => {
  const failedRun = (/** @type {number} */ id: number, /** @type {string} */ name: string) => ({ ...trunkRun({ id, name, conclusion: "failure", updated_at: iso(NOW - id * MINUTE) }) });
  /** The documents of a repository whose completed runs are `runs`: each has a successful job and a failed one (5002), which carries the one annotation. */
  const routes = (/** @type {Record<string, any>[]} */ runs: Record<string, any>[], /** @type {string} */ message: string = "Error: Resource not accessible by integration") => /** @type {RestDocuments} */ ({
    [CI_RUNS]: { workflow_runs: runs },
    ...Object.fromEntries(runs.map((run) => [jobsPath(run.id), { jobs: [{ id: 5001, conclusion: "success" }, { id: 5002, conclusion: "failure" }] }])),
    [annotationsPath(5002)]: [{ message, annotation_level: "failure" }],
  });

  test("gives every completed run its annotations, read only for a FAILED run and only from its FAILED jobs", async () => {
    const github = fakeGithub(routes([failedRun(3, "deploy"), trunkRun({ id: 2, name: "auto-arm" })]));
    const runs = await readCiRuns({ github, repo: REPO, stateDir: freshDirectory() });
    assert.deepEqual(runs.map((run) => run.annotations.map((note: any) => note.message)), [["Error: Resource not accessible by integration"], []]);
    assert.deepEqual(github.calls.map((path) => path.replace(/^repos\/example\/project\//, "")), [
      "actions/runs?status=completed&per_page=20", "actions/runs/3/jobs?per_page=100", "check-runs/5002/annotations?per_page=100",
    ]);
  });

  test("through the source: a permission annotation is one incident:ci-permission event, and the same run with a different annotation is none", async () => {
    for (const [message, expected] of /** @type {[string, number][]} */ ([["Error: Resource not accessible by integration", 1], ["Error: process exited with code 1", 0]])) {
      const runs = await readCiRuns({ github: fakeGithub(routes([failedRun(3, "deploy")], message)), repo: REPO, stateDir: freshDirectory() });
      assert.equal(ciPermissionEvents(runs, NOW).filter((event) => event.resolved === false).length, expected, message);
    }
  });

  test("a completed run's annotations are read ONCE: the second pass costs the list and nothing else", async () => {
    const stateDir = freshDirectory();
    await readCiRuns({ github: fakeGithub(routes([failedRun(3, "deploy")])), repo: REPO, stateDir });
    const second = fakeGithub(routes([failedRun(3, "deploy")]));
    const runs = await readCiRuns({ github: second, repo: REPO, stateDir });
    assert.equal(second.calls.length, 1);
    assert.equal(runs[0].annotations.length, 1, "the kept annotations are still handed to the source");
  });

  test("a backlog of failed runs is read six at a time, and a run not yet read THROWS rather than reading as clean", async () => {
    const stateDir = freshDirectory();
    const failures = Array.from({ length: 8 }, (_, index) => failedRun(10 + index, "deploy"));
    await assert.rejects(readCiRuns({ github: fakeGithub(routes(failures)), repo: REPO, stateDir }), /2 failed run\(s\) have no annotations read yet/);
    const next = fakeGithub(routes(failures));
    const runs = await readCiRuns({ github: next, repo: REPO, stateDir });
    assert.equal(runs.length, 8);
    assert.equal(next.calls.filter((path) => /\/jobs/.test(path)).length, 2, "the six already read are not read again");
  });

  test("a failing list or jobs call throws", async () => {
    await assert.rejects(readCiRuns({ github: failingGithub(), repo: REPO, stateDir: freshDirectory() }), /502/);
    await assert.rejects(readCiRuns({ github: fakeGithub({ ...routes([failedRun(3, "deploy")]), [jobsPath(3)]: DOWN }), repo: REPO, stateDir: freshDirectory() }), /502/);
  });
});

// ---- readGateUnit

describe("readGateUnit", () => {
  const RAN = 1790950909;
  const COMPLETED = (RAN - 120) * 1000;
  const recordIn = (/** @type {number | null} */ at: number | null, exit = 0) => {
    const path = join(freshDirectory(), COMPLETION_FILE);
    if (at !== null) writeCompletion(path, { at, exit });
    return path;
  };
  const recordHolding = (content: string) => {
    const path = recordIn(null);
    writeFileSync(path, content);
    return path;
  };
  const ask = (/** @type {string | Error} */ text: string | Error, { unit = "example-work-tick.service", recordPath = recordIn(COMPLETED) } = {}) => {
    const calls: string[][] = /** @type {string[][]} */ ([]);
    const read = readGateUnit({ unit, recordPath, systemctl: async (argv) => { calls.push(argv); if (text instanceof Error) throw text; return text; } });
    return { read, calls };
  };

  test("a unit that is running reads not failed: it last RAN when it went inactive, and a tick last COMPLETED when the record says", async () => {
    const { read, calls } = ask(systemdShow({ ActiveState: "activating", StateChangeTimestamp: "@1790950951", InactiveEnterTimestamp: `@${RAN}` }));
    assert.deepEqual(await read, { failed: false, lastRunAt: RAN * 1000, lastRecordAt: COMPLETED });
    assert.deepEqual(calls, [["--user", "show", "example-work-tick.service", "--timestamp=unix", "-p", SYSTEMD_PROPERTIES]]);
  });

  test("a failed unit reads failed, and when it entered that state", async () => {
    const { read } = ask(systemdShow({ ActiveState: "failed", StateChangeTimestamp: "@1790951000", InactiveEnterTimestamp: `@${RAN}` }));
    assert.deepEqual(await read, { failed: true, failedAt: 1790951000 * 1000, lastRunAt: RAN * 1000, lastRecordAt: COMPLETED });
  });

  test("the record's time is what a tick that exited ATTENTION left, so the organisation waiting is not the gate crashing", async () => {
    const { read } = ask(systemdShow({ ActiveState: "inactive", StateChangeTimestamp: `@${RAN}`, InactiveEnterTimestamp: `@${RAN}` }), { recordPath: recordIn(COMPLETED, 1) });
    assert.equal((await read).lastRecordAt, COMPLETED);
  });

  test("a failing systemctl, a unit it knows no run of, no unit name and unparseable output all throw", async () => {
    await assert.rejects(ask(new Error("Failed to connect to bus")).read, /bus/);
    await assert.rejects(ask(systemdShow({ ActiveState: "inactive", StateChangeTimestamp: "", InactiveEnterTimestamp: "" })).read, /no such time/);
    await assert.rejects(ask(systemdShow({ ActiveState: "inactive", StateChangeTimestamp: "@0", InactiveEnterTimestamp: "@0" })).read, /no such time/);
    await assert.rejects(ask("garbage").read, /no ActiveState/);
    await assert.rejects(readGateUnit({ unit: undefined, recordPath: recordIn(COMPLETED), systemctl: async () => "" }), /name is not known/);
  });

  test("an ABSENT or UNREADABLE completion record is a thrown TypeError, never a clean reading", async () => {
    const running = systemdShow({ ActiveState: "inactive", StateChangeTimestamp: `@${RAN}`, InactiveEnterTimestamp: `@${RAN}` });
    await assert.rejects(ask(running, { recordPath: recordIn(null) }).read, (error) => error instanceof TypeError && /no work-tick completion record/.test(error.message));
    for (const [content, why] of /** @type {[string, RegExp][]} */ ([["not json", /is not JSON/], ["{}", /numeric `at`/], ['{"at":"soon","exit":0}', /numeric `at`/], ['{"at":1}', /integer `exit`/]])) {
      await assert.rejects(ask(running, { recordPath: recordHolding(content) }).read, (error) => error instanceof TypeError && why.test(error.message), content);
    }
  });

  test("through the source: a tick that completed 3 minutes ago is quiet, 8 minutes ago is the gate down (the positive control)", async () => {
    const unitText = systemdShow({ ActiveState: "active", StateChangeTimestamp: seconds(NOW - MINUTE), InactiveEnterTimestamp: seconds(NOW - MINUTE) });
    for (const [age, expected] of [[3, 0], [8, 1]]) {
      const { events } = await observeHost({ github: healthy(), unitText, completedAt: NOW - age * MINUTE });
      assert.equal(events.filter((event) => event.key === "incident:gate-crash" && event.resolved === false).length, expected, `${age} minutes`);
    }
  });

  test("through the source, the 2026-10-02 shape: the unit ran a minute ago and a tick last completed 2 hours ago is the gate down, and says so", async () => {
    const unitText = systemdShow({ ActiveState: "inactive", StateChangeTimestamp: seconds(NOW - MINUTE), InactiveEnterTimestamp: seconds(NOW - MINUTE) });
    const { readers } = readersFor({ github: healthy(), unitText, completedAt: NOW - 2 * 60 * MINUTE });
    const { events } = await observeIncidents({ now: () => NOW, readers, log: () => {} });
    const [down] = events.filter((event) => event.key === "incident:gate-crash");
    assert.equal(down.resolved, false);
    assert.match(String(down.text), /last tick that COMPLETED was at 2026-10-02T10:00:00\.000Z \(2h 00m ago\), and ticks are still starting/);
  });

  test("through the source: no record at all is cannot-ask for that kind and NO event, not an all-clear", async () => {
    const lines = /** @type {string[]} */ ([]);
    const { readers } = readersFor({ github: healthy(), completedAt: null });
    const { events, cannotAsk } = await observeIncidents({ now: () => NOW, readers, log: (line) => lines.push(line) });
    assert.equal(events.filter((event) => event.key === "incident:gate-crash").length, 0);
    assert.deepEqual(cannotAsk.map(({ source }) => source), ["incident:gate-crash"]);
    assert.match(cannotAsk[0].reason, /no work-tick completion record/);
  });
});

// ---- readFixRow

describe("readFixRow", () => {
  test("an open `incident` row whose body names the key, with no comment yet, is just its number", async () => {
    const github = fakeGithub({ [INCIDENTS]: [fixRowIssue(3500, KEY)] });
    assert.deepEqual(await readFixRow({ github, repo: REPO, key: KEY }), { number: 3500 });
    assert.deepEqual(github.calls, [INCIDENTS], "no comments call for a row with none");
  });

  test("the newest comment BY AN ORG ACCOUNT is the one named, and a newer comment from anyone else is not the org's word", async () => {
    const github = fakeGithub({
      [INCIDENTS]: [fixRowIssue(3500, KEY, { comments: 4 })],
      [commentsPath(3500, 1)]: [
        commentOf("a11ign-ai-leads", "2026-10-04T10:00:00Z", "promoted"), commentOf("a11ign-ai-workers", "2026-10-04T11:00:00Z", "claimed, fixing"),
        commentOf("a-person", "2026-10-04T11:30:00Z", "any news?"), commentOf("a11ign-ai-leads", "2026-10-04T09:00:00Z", "filed"),
      ],
    });
    assert.deepEqual(await readFixRow({ github, repo: REPO, key: KEY }), { number: 3500, comment: { author: "a11ign-ai-workers", at: Date.parse("2026-10-04T11:00:00Z"), text: "claimed, fixing" } });
  });

  test("agent-org#797 a GitHub App's comment is the org's word: the REST `<slug>[bot]` login is read, a person's newer one still is not", async () => {
    const github = fakeGithub({
      [INCIDENTS]: [fixRowIssue(3500, KEY, { comments: 3 })],
      [commentsPath(3500, 1)]: [
        commentOf("a11ign-ai-leads", "2026-10-04T10:00:00Z", "promoted"), commentOf("a11ign-workers[bot]", "2026-10-04T11:00:00Z", "claimed by the App"),
        commentOf("a-person", "2026-10-04T11:30:00Z", "any news?"),
      ],
    });
    assert.deepEqual(await readFixRow({ github, repo: REPO, key: KEY }), { number: 3500, comment: { author: "a11ign-workers[bot]", at: Date.parse("2026-10-04T11:00:00Z"), text: "claimed by the App" } });
  });

  test("the comments are read from the LAST page the listing's count names, and a page with no org comment sends the walk back one", async () => {
    const github = fakeGithub({
      [INCIDENTS]: [fixRowIssue(3500, KEY, { comments: 101 })],
      [commentsPath(3500, 2)]: [commentOf("a-person", "2026-10-04T12:00:00Z", "one more from outside")],
      [commentsPath(3500, 1)]: [commentOf("a11ign-bot", "2026-10-04T08:00:00Z", "first word")],
    });
    const row = await readFixRow({ github, repo: REPO, key: KEY });
    assert.equal(row?.comment?.text, "first word");
    assert.deepEqual(github.calls.map((call) => call.split("&page=")[1]).filter(Boolean), ["2", "1"]);
  });

  test("a row with comments and none from the org is just its number (nobody from the org has spoken)", async () => {
    const github = fakeGithub({ [INCIDENTS]: [fixRowIssue(3500, KEY, { comments: 1 })], [commentsPath(3500, 1)]: [commentOf("a-person", "2026-10-04T12:00:00Z", "hello")] });
    assert.deepEqual(await readFixRow({ github, repo: REPO, key: KEY }), { number: 3500 });
  });

  test("GitHub answering with no row that names the key is null: the one reading that says nobody has picked it up", async () => {
    assert.equal(await readFixRow({ github: fakeGithub({ [INCIDENTS]: [] }), repo: REPO, key: KEY }), null);
    const others = [fixRowIssue(3501, "incident:fleet-down"), fixRowIssue(3502, null), fixRowIssue(3503, `${KEY}-extra`)];
    assert.equal(await readFixRow({ github: fakeGithub({ [INCIDENTS]: others }), repo: REPO, key: KEY }), null, "a row for another key, with no marker, or naming a longer key, is not this one's");
  });

});

describe("readFixRow", () => {
  test("GitHub failing THROWS, which is not null (the positive control for the empty list above)", async () => {
    await assert.rejects(readFixRow({ github: fakeGithub({ [INCIDENTS]: DOWN }), repo: REPO, key: KEY }), /HTTP 502/);
    await assert.rejects(readFixRow({ github: fakeGithub({ [INCIDENTS]: { message: "Bad credentials" } }), repo: REPO, key: KEY }), /an array was expected/);
    await assert.rejects(readFixRow({ github: fakeGithub({ [INCIDENTS]: [fixRowIssue(3500, KEY, { comments: 1 })], [commentsPath(3500, 1)]: DOWN }), repo: REPO, key: KEY }), /HTTP 502/);
  });

  test("of several open items naming the key, the oldest is named", async () => {
    const github = fakeGithub({ [INCIDENTS]: [fixRowIssue(3600, KEY), fixRowIssue(3510, KEY), fixRowIssue(3505, KEY)] });
    assert.deepEqual(await readFixRow({ github, repo: REPO, key: KEY }), { number: 3505 });
  });

  test("#3449: an open PULL REQUEST labelled `incident` with the key's line is the fix, and its `session:` label is the holder", async () => {
    const pr = fixRowIssue(3600, KEY, { pull_request: { url: "x" }, labels: [{ name: "incident" }, { name: "session:worker-3449" }] });
    const github = fakeGithub({ [INCIDENTS]: [pr] });
    assert.deepEqual(await readFixRow({ github, repo: REPO, key: KEY }), { number: 3600, holder: "worker-3449" });
    assert.deepEqual(github.calls, [INCIDENTS], "only OPEN items are asked for: a merged or closed fix is not the fix in flight");
  });

  test("#3449: a pull request with no `session:` label is still the fix, with no holder; one naming another key, or none, is not", async () => {
    const bare = fixRowIssue(3601, KEY, { pull_request: {} });
    assert.deepEqual(await readFixRow({ github: fakeGithub({ [INCIDENTS]: [bare] }), repo: REPO, key: KEY }), { number: 3601 });
    const notThis = [fixRowIssue(3602, "incident:fleet-down", { pull_request: {} }), fixRowIssue(3603, null, { pull_request: {} })];
    assert.equal(await readFixRow({ github: fakeGithub({ [INCIDENTS]: notThis }), repo: REPO, key: KEY }), null);
  });

  test("#3449: a fix PR and a row both open: the older number is named, and its holder travels with it", async () => {
    const row = fixRowIssue(3700, KEY, { labels: [{ name: "incident" }, { name: "session:product-manager" }] });
    const pr = fixRowIssue(3650, KEY, { pull_request: {}, labels: [{ name: "incident" }, { name: "session:worker-1" }] });
    assert.deepEqual(await readFixRow({ github: fakeGithub({ [INCIDENTS]: [row, pr] }), repo: REPO, key: KEY }), { number: 3650, holder: "worker-1" });
  });

  test("a key that is not an incident key is refused before GitHub is asked, and a stall key is not one (A11-503)", async () => {
    const github = fakeGithub();
    for (const key of ["request:example/project#1", "summary:2026-10-02", "stall:no-merge", "stall:all-idle", "incident:", "incident:a&state=closed", ""]) {
      await assert.rejects(readFixRow({ github, repo: REPO, key }), /not an incident key/, key);
    }
    assert.deepEqual(github.calls, []);
  });

  test("createReaders wires it, and every path it asks passes the read-only allowlist", async () => {
    const github = fakeGithub({ [INCIDENTS]: [fixRowIssue(3503, "incident:trunk-red", { comments: 1 })], [commentsPath(3503, 1)]: [commentOf("a11ign-ai-workers", "2026-10-04T11:00:00Z", "on it")] });
    const { readers } = readersFor({ github });
    assert.equal((await readers.readFixRow("incident:trunk-red"))?.comment?.text, "on it");
    assert.equal(github.calls.length, 2);
    for (const call of github.calls) assert.doesNotThrow(() => assertReadOnlyGh(["api", call]), call);
  });
});

// ---- readEpisodeStart

describe("readEpisodeStart", () => {
  const ledgerOf = (/** @type {Record<string, unknown>[]} */ ...lines: Record<string, unknown>[]) => {
    const path = join(freshDirectory(), "ledger.jsonl");
    writeFileSync(path, lines.map((line) => `${JSON.stringify(line)}\n`).join(""));
    return path;
  };
  const line = (/** @type {string} */ ts: string, /** @type {string} */ kind: string, /** @type {string} */ status: string = "sent", /** @type {string} */ key: string = KEY) => ({ key, kind, status, ts });

  test("is when the chairman was first told of the open episode, not the later update or reminder", () => {
    const ledgerPath = ledgerOf(line("2026-10-04T10:00:00Z", "first"), line("2026-10-04T11:00:00Z", "reminder"), line("2026-10-04T11:30:00Z", "update"));
    assert.equal(readEpisodeStart({ ledgerPath, key: KEY }), Date.parse("2026-10-04T10:00:00Z"));
  });

  test("after a clear it is the NEXT episode's first send, and null when no episode is open", () => {
    const cleared = [line("2026-10-04T10:00:00Z", "first"), line("2026-10-04T10:40:00Z", "cleared")];
    assert.equal(readEpisodeStart({ ledgerPath: ledgerOf(...cleared), key: KEY }), null);
    assert.equal(readEpisodeStart({ ledgerPath: ledgerOf(...cleared, line("2026-10-04T13:00:00Z", "first")), key: KEY }), Date.parse("2026-10-04T13:00:00Z"));
  });

  test("a failed send is not being told, a withdrawn digest entry ends the episode, and another key's lines are not this one's", () => {
    const ledgerPath = ledgerOf(line("2026-10-04T10:00:00Z", "first", "failed"), line("2026-10-04T10:05:00Z", "first", "sent", "incident:fleet-down"), line("2026-10-04T10:10:00Z", "first", "digested"),
      line("2026-10-04T10:20:00Z", "withdrawn", "withdrawn"));
    assert.equal(readEpisodeStart({ ledgerPath, key: KEY }), null);
    assert.equal(readEpisodeStart({ ledgerPath, key: "incident:fleet-down" }), Date.parse("2026-10-04T10:05:00Z"));
  });

  test("a missing ledger is no episode, and createReaders reads the ledger beside the samples unless told otherwise", () => {
    assert.equal(readEpisodeStart({ ledgerPath: join(freshDirectory(), "absent.jsonl"), key: KEY }), null);
    const stateDir = freshDirectory();
    writeFileSync(join(stateDir, "ledger.jsonl"), `${JSON.stringify(line("2026-10-04T10:00:00Z", "first"))}\n`);
    assert.equal(readersFor({ github: fakeGithub(), stateDir }).readers.readEpisodeStart(KEY), Date.parse("2026-10-04T10:00:00Z"));
  });
});

// ---- readFleetState

describe("readFleetState", () => {
  const stateFile = (/** @type {unknown} */ content: unknown, /** @type {number} */ writtenAt: number = NOW) => {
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

// ---- readFleetDrift

describe("readFleetDrift", () => {
  const mirrorFile = (/** @type {unknown} */ content: unknown) => {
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

// ---- the allowlist, the account's calls, and `main`

