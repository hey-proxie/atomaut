/**
 * The failure-class index is the project's file, merged before this tool's pull request, so until a host's checkout has it the test reads only the fixture.
 * A kind is seeded with `guard: null` and a `guardNote`, which a later guard replaces, so each kind needs a name and either a guard or the note that says why it has none.
 */
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parseFailureClasses } from "./class-repeat-program.ts";
import { FAILURE_KINDS, FAILURE_LEDGER_FILE, mainRedEvents, parseFailureLedger, recordFailure, recordFailures, repeatsIn } from "./failure-ledger.ts";
import { handRerouteEvents, recordHandReroutes } from "./hand-fix-ledger.ts";
import type { Change } from "./hand-fix-ledger.types.ts";
import { unresolvedOwnerEvents } from "../pulls/pr-ownership.ts";
import { HOME_CHECKOUT } from "../project/project-config.ts";
import type { ScratchBody } from "./failure-ledger.types.ts";

const NOW = Date.parse("2026-10-09T10:00:00Z");
const HOUR = 3_600_000;
const scratch = () => mkdtempSync(join(tmpdir(), "failure-ledger-"));

function inScratch(body: ScratchBody) {
  const directory = scratch();
  try { body(directory, join(directory, "state", FAILURE_LEDGER_FILE)); } finally { rmSync(directory, { recursive: true, force: true }); }
}

test("two main-red events with different refs read back as one repeat of main-red", () => {
  inScratch((_directory, logPath) => {
    recordFailure({ logPath, classKey: "main-red", ref: "run/1", now: NOW });
    recordFailure({ logPath, classKey: "main-red", ref: "run/2", now: NOW + HOUR });
    const entries = parseFailureLedger(readFileSync(logPath, "utf8"));
    assert.deepEqual(repeatsIn(entries, { windowMs: 24 * HOUR }), [{ classKey: "main-red", refs: ["run/1", "run/2"] }]);
  });
});

test("the same ref twice is NOT a repeat (negative control for the test above)", () => {
  inScratch((_directory, logPath) => {
    recordFailure({ logPath, classKey: "main-red", ref: "run/1", now: NOW });
    recordFailure({ logPath, classKey: "main-red", ref: "run/1", now: NOW + HOUR });
    const entries = parseFailureLedger(readFileSync(logPath, "utf8"));
    assert.equal(entries.length, 2, "both lines are in the log; only the DISTINCT refs count");
    assert.deepEqual(repeatsIn(entries, { windowMs: 24 * HOUR }), []);
  });
});

test("one ref under two kinds is not a repeat of either, and an event older than the window is not counted", () => {
  const entries = parseFailureLedger("main-red\t1000\ta\nhand-reroute\t2000\ta\nmain-red\t3000\tb\n");
  assert.deepEqual(repeatsIn(entries, { windowMs: 5000 }).map((r) => r.classKey), ["main-red"]);
  assert.deepEqual(repeatsIn(entries, { windowMs: 1500, now: 3000 }), [], "the first main-red is outside the window, so only one ref is left");
});

test("a malformed line throws, naming the line", () => {
  for (const bad of ["main-red\tnot-a-time\tref\n", "main-red\t5\n", "main-red\t5\tref\textra\n", "\t5\tref\n"]) {
    assert.throws(() => parseFailureLedger(bad, "failure-ledger"), /failure-ledger has a line that is not/, JSON.stringify(bad));
  }
  assert.equal(parseFailureLedger("main-red\t5\tref\n\n").length, 1, "the twin: a well-formed line parses, so the throws above are about the line");
});

test("an append to an unwritable path is reported and does not throw out of the recorder", () => {
  inScratch((directory) => {
    writeFileSync(join(directory, "a-file"), "");
    const logPath = join(directory, "a-file", "failure-ledger");
    const reported: string[] = [];
    const result = recordFailure({ logPath, classKey: "main-red", ref: "run/1", now: NOW, report: (line) => { reported.push(line); } });
    assert.equal(result.appended, 0);
    assert.ok(result.refused !== null);
    assert.equal(reported.length, 1);
    assert.match(reported[0], /NOT RECORDED main-red run\/1/);
    const batch = recordFailures({ logPath, events: [{ classKey: "main-red", ref: "run/1" }], now: NOW, report: (line) => { reported.push(line); } });
    assert.equal(batch.appended, 0);
    assert.ok(reported.length > 1, "the batch reports its refusal too");
  });
});

test("a ref that would corrupt the log is refused and reported, not written", () => {
  inScratch((_directory, logPath) => {
    const reported: string[] = [];
    for (const ref of ["", "a\tb", "a\nb"]) recordFailure({ logPath, classKey: "main-red", ref, now: NOW, report: (line) => { reported.push(line); } });
    assert.equal(reported.length, 3);
    assert.equal(existsSync(logPath), false);
  });
});

test("recordFailures writes an event once however many ticks see it, and dates an event by its source when it has one", () => {
  inScratch((_directory, logPath) => {
    const events = [{ classKey: "main-red", ref: "run/1" }, { classKey: "hand-reroute", ref: "abc", at: NOW - HOUR }];
    assert.deepEqual(recordFailures({ logPath, events, now: NOW }), { appended: 2, skipped: 0, refused: null });
    assert.deepEqual(recordFailures({ logPath, events, now: NOW + HOUR }), { appended: 0, skipped: 2, refused: null }, "the second tick appends nothing");
    assert.deepEqual(recordFailures({ logPath, events: [{ classKey: "main-red", ref: "run/2" }], now: NOW + HOUR }).appended, 1, "twin: a new ref IS written");
    assert.deepEqual(parseFailureLedger(readFileSync(logPath, "utf8")).map((entry) => [entry.classKey, entry.ref, entry.at]),
      [["main-red", "run/1", NOW], ["hand-reroute", "abc", NOW - HOUR], ["main-red", "run/2", NOW + HOUR]]);
  });
});

test("a log with a malformed line is reported, and the new event is still written", () => {
  inScratch((_directory, logPath) => {
    recordFailure({ logPath, classKey: "main-red", ref: "run/1", now: NOW });
    writeFileSync(logPath, `${readFileSync(logPath, "utf8")}garbage\n`);
    const reported: string[] = [];
    const result = recordFailures({ logPath, events: [{ classKey: "main-red", ref: "run/2" }], now: NOW, report: (line) => { reported.push(line); } });
    assert.equal(result.appended, 1);
    assert.match(reported.join("\n"), /could not read .* to skip what is logged/);
  });
});

const sourceOf = (pr: any) => ({ source: pr.labelled ? "label" : "ceo" });

test("the source adapters: a red main, an unowned pull request, a hand fix", () => {
  assert.deepEqual(mainRedEvents({ url: "https://github.com/x/y/actions/runs/9", runId: 9 }).events, [{ classKey: "main-red", ref: "https://github.com/x/y/actions/runs/9" }]);
  assert.deepEqual(mainRedEvents(null).events, [], "a green main records nothing");
  assert.deepEqual(mainRedEvents(undefined).events, [], "an unreadable main records nothing");
  const prs = [{ number: 1, labelled: true }, { number: 2 }, { number: 3, repo: "a11ign/agent-org" }];
  assert.deepEqual(unresolvedOwnerEvents(prs, sourceOf, { homeRepo: "a11ign/a11ign" }), [
    { classKey: "owner-unresolved", ref: "a11ign/a11ign#2" }, { classKey: "owner-unresolved", ref: "a11ign/agent-org#3" }]);
  const reading: any = { status: "read", current: { entries: [{ key: "pr-7", at: "2026-10-08T00:00:00Z" }] } };
  assert.deepEqual(handRerouteEvents(reading), [{ classKey: "hand-reroute", ref: "pr-7", at: Date.parse("2026-10-08T00:00:00Z") }]);
  assert.deepEqual(handRerouteEvents({ status: "unknown", current: null } as any), [], "an unread window is not a quiet one");
});

const refused = () => { throw new Error("gh: HTTP 502"); };

test("the hand-reroute recorder reads at most once a day, reports a refused read, and never throws", () => {
  inScratch((directory, logPath) => {
    const markerPath = join(directory, "state-marker");
    const change: Change = { key: "pr-7", number: 7, title: "t", at: new Date(NOW - 2 * HOUR).toISOString(), author: "DanBeckDev", actors: ["DanBeckDev"], body: null };
    let reads = 0;
    const read = () => { reads += 1; return [change]; };
    assert.equal(recordHandReroutes({ logPath, markerPath, now: NOW, read }), 1);
    assert.equal(recordHandReroutes({ logPath, markerPath, now: NOW + HOUR, read }), 0);
    assert.equal(reads, 1, "the second tick, an hour later, made no read");
    assert.equal(recordHandReroutes({ logPath, markerPath, now: NOW + 25 * HOUR, read }), 0, "a day later it reads again, and the change is already logged");
    assert.equal(reads, 2);
    const reported: string[] = [];
    assert.equal(recordHandReroutes({ logPath, markerPath, now: NOW + 60 * HOUR, read: refused, report: (line) => { reported.push(line); } }), 0);
    assert.match(reported.join("\n"), /hand fixes not read \(gh: HTTP 502\)/);
  });
});

test("the six event kinds are seeded, and the index that carries them still parses", () => {
  assert.deepEqual([...FAILURE_KINDS], ["main-red", "pr-red", "owner-unresolved", "worker-excluded", "hand-reroute", "chairman-correction"]);
  const fixture = parseFailureClasses(JSON.stringify({ classes: FAILURE_KINDS.map((id) => ({ id, name: id, guard: null, guardNote: "n" })) }));
  assert.deepEqual(fixture?.map((c) => c.id), [...FAILURE_KINDS], "positive control: the parser carries the six when they are there");
  const real = join(HOME_CHECKOUT, ".agent-org/failure-classes.json");
  const index = existsSync(real) ? parseFailureClasses(readFileSync(real, "utf8")) : null;
  const carried = (index ?? []).map((c) => c.id);
  if (FAILURE_KINDS.some((kind) => !carried.includes(kind))) {
    assert.ok(index === null || !carried.includes("main-red"), `${real} carries some of the six event kinds but not all: ${carried.join(",")}`);
    return;
  }
  const seeded = index!.filter((entry) => FAILURE_KINDS.includes(entry.id));
  for (const c of seeded) {
    assert.ok(c.name !== "" && (((c.guard === null ? (c.guardNote ?? "") : String(c.guard).trim())) !== ""), `${c.id}: a name, and a guard or a guardNote`);
  }
  assert.ok(index!.some((c) => c.id === "unreleased-merge"), "the existing row-defect entries are left as they are");
});

const LEG = "checks (cross-repo)";
test("a keyed red with no url is still named by its repository", () => {
  assert.deepEqual(mainRedEvents({ runId: 3, repo: "a11ign/lab" }).events, [{ classKey: "main-red", ref: "a11ign/lab/runs/3" }]);
  assert.deepEqual(mainRedEvents({ runId: 3 }).events, [{ classKey: "main-red", ref: "primary/runs/3" }], "twin: the primary's fallback is unchanged");
  assert.deepEqual(mainRedEvents({ failedJobs: [LEG] }, null), { events: [], open: null }, "a red that names no run is no event");
});
