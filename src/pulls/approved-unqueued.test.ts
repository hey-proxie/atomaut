import assert from "node:assert/strict";
import { mkdtempSync, readFileSync,rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after,afterEach, test } from "node:test";

import { FAILURE_LEDGER_FILE,parseFailureLedger } from "../failures/failure-ledger.ts";
import { present } from "../lib/present.ts";
import { forgetActivation, seeded as seededIn } from "../plugins/fakes/pulls/approved-unqueued-world.test.support.ts";
import type { Seed } from "../plugins/fakes/pulls/approved-unqueued-world.types.ts";
import { seenOf } from "./approved-unqueued.test.support.ts";
import { postApprovedUnqueued,UNQUEUED_MINUTES } from "./approved-unqueued-program.ts";
import { MERGED_WINDOW,P90_TARGET_MINUTES } from "./approved-unqueued-program/approval-to-queue.ts";
import { ago, merged, MIN,NOW, pr, REPO } from "./approved-unqueued-program/approved-unqueued.test.support.ts";
import { countOf, parseKey,READING_ROW, renderReading } from "./approved-unqueued-program/day-comment.ts";
import { APPROVED_UNQUEUED_KIND,PERSIST_DAYS } from "./approved-unqueued-program/persistence.ts";
import { readReading } from "./approved-unqueued-program/reading.ts";

const OTHER = "o/other";

test("the named constants are the row's figures", () => {
  assert.deepEqual([UNQUEUED_MINUTES, P90_TARGET_MINUTES, MERGED_WINDOW, PERSIST_DAYS, READING_ROW], [15, 5, 40, 2, 928]);
});

afterEach(() => forgetActivation());

const seeded = (world: Seed = {}) => seededIn({ repo: REPO, now: NOW, readingRow: READING_ROW }, world);

test("a reading lists the unarmed ones, asks for arming only past the threshold, and never for a draft", () => {
  const prs = [pr({ number: 1 }), pr({ number: 2 }, 5), pr({ number: 3, isDraft: true }), pr({ number: 4, labels: ["hold:worker-9"] }), pr({ number: 5 }), pr({ number: 6, reviewDecision: "REVIEW_REQUIRED" })];
  const gh = seeded({ prs, armed: [5] });
  const reading = readReading({ prs, repos: [REPO], now: NOW, run: gh.run });
  assert.deepEqual(reading.listed.map((row) => [row.number, row.reason]).toSorted((a, b) => Number(a[0]) - Number(b[0])), [[1, "not armed"], [3, "draft"], [4, "hold"]]);
  const armingAsked = gh.asked("armedNodeOf").map((request) => Number(request.number));
  assert.deepEqual(armingAsked.toSorted((a, b) => a - b), [1, 4, 5]);
  assert.deepEqual(gh.asked("reviewsOf"), [], "the tick's list carries the reviews, so none is read");
  assert.deepEqual(reading.unread, []);
});

test("a pull request in a repository that is not declared is not read", () => {
  const prs = [pr({ repo: OTHER })];
  const reading = readReading({ prs, repos: [REPO], now: NOW, run: seeded({ prs }).run });
  assert.deepEqual(reading.listed, []);
  assert.equal(readReading({ prs, repos: [REPO, OTHER], now: NOW, run: seeded({ prs }).run }).listed.length, 1);
});

test("an arming read that fails is named unread and is not counted; with nothing else listed the day is `unread`, never 0", () => {
  const gh = seeded({ prs: [pr()] });
  gh.held.failures.set("armedNodeOf", new Error("gh refused: the arming read"));
  const reading = readReading({ prs: [pr()], repos: [REPO], now: NOW, run: gh.run });
  assert.equal(reading.listed.length, 0);
  assert.equal(reading.unread.length, 1);
  assert.equal(countOf(reading), "unread");
  assert.match(renderReading(reading), /count=unread/);
  const young = [pr({}, 5)];
  const clean = readReading({ prs: young, repos: [REPO], now: NOW, run: seeded({ prs: young }).run });
  assert.equal(countOf(clean), 0);
});

test("reviews missing from the tick's list are read once, per candidate", () => {
  const bare = { ...pr(), reviews: undefined };
  const gh = seeded({ prs: [bare] });
  present(gh.held.pulls.get(7), "the pull request with number 7 in the fake").reviews = [{ state: "APPROVED", submittedAt: ago(40) }];
  const reading = readReading({ prs: [bare], repos: [REPO], now: NOW, run: gh.run });
  assert.equal(reading.listed[0]?.waitingMinutes, 40);
  assert.deepEqual(gh.asked("reviewsOf").map((request) => request.number), [7], "read once, for the one candidate that lacked them");
});

test("the comment's first line is its key, and it round-trips", () => {
  const prs = [pr({ number: 1 }), pr({ number: 4, labels: ["hold:worker-9"] })];
  const reading = readReading({ prs, repos: [REPO], now: NOW, run: seeded({ prs }).run });
  const text = renderReading(reading);
  assert.deepEqual(parseKey(text), { day: "2026-10-11", count: 2 });
  assert.match(text, /hold \(worker-9\)/);
  assert.match(text, /p90 approval-to-queue, last 40 merged/);
  assert.equal(parseKey("an ordinary comment"), null);
});

const dayBody = (day: string, count: number) => `<!-- approved-unqueued: ${day} count=${count} -->\nthe day's reading`;

/** A private directory for the failure ledger, removed after the file's tests (an `rmSync` of each path this file made). */
const made: string[] = [];

after(() => { for (const directory of made) rmSync(directory, { recursive: true, force: true }); });

const scratch = (): string => {
  const directory = mkdtempSync(join(tmpdir(), "approved-unqueued-"));
  made.push(directory);
  return directory;
};

const ledgerIn = (directory: string) => {
  try {
    return parseFailureLedger(readFileSync(join(directory, FAILURE_LEDGER_FILE), "utf8"));
  } catch {
    return [];
  }
};

test("the first post of the day creates ONE comment, and files nothing for a first day", () => {
  const directory = scratch();
  const gh = seeded({ prs: [pr()], merged: [merged(1, { approvedMin: 200, queuedMin: 196 })] });
  const result = postApprovedUnqueued({ prs: [pr()], repos: [REPO], repo: REPO, now: NOW, run: gh.run, logPath: join(directory, FAILURE_LEDGER_FILE) });
  assert.deepEqual([result.posted, seenOf(result).how, seenOf(result).count, result.incidents], [true, "created", 1, 0]);
  assert.equal(gh.writes().length, 1);
  assert.deepEqual([gh.writes()[0].op, gh.writes()[0].request.row, gh.writes()[0].request.repo], ["postRowComment", READING_ROW, REPO]);
  assert.match(gh.comments()[0].body, /\| o\/home \| 4\.0 \| 1 of 1 \| within \|/);
  assert.deepEqual(ledgerIn(directory), []);
});

test("a re-run edits the day's comment and does not duplicate it; the tick's own call reads nothing more", () => {
  const directory = scratch();
  const logPath = join(directory, FAILURE_LEDGER_FILE);
  const gh = seeded({ prs: [pr({ number: 1 }), pr({ number: 2 })] });
  postApprovedUnqueued({ prs: [pr({ number: 1 })], repos: [REPO], repo: REPO, now: NOW, run: gh.run, logPath });
  const before = gh.calls.length;
  const again = postApprovedUnqueued({ prs: [pr({ number: 1 })], repos: [REPO], repo: REPO, now: NOW + 2 * MIN, run: gh.run, logPath });
  assert.deepEqual([again.posted, seenOf(again).why], [false, "already-posted"]);
  assert.deepEqual(gh.calls.slice(before).map((call) => call.op), ["keyedCommentsOf"], "only the comments read: no pull request, arming or merged read");
  const refreshed = postApprovedUnqueued({ prs: [pr({ number: 1 }), pr({ number: 2 })], repos: [REPO], repo: REPO, now: NOW, run: gh.run, logPath, refresh: true });
  assert.deepEqual([refreshed.posted, seenOf(refreshed).how], [true, "edited"]);
  assert.equal(gh.comments().length, 1, "one comment for the day");
  assert.match(gh.comments()[0].body, /count=2/);
  assert.equal(gh.writes().filter((call) => call.op === "postRowComment").length, 1);
  const same = postApprovedUnqueued({ prs: [pr({ number: 1 }), pr({ number: 2 })], repos: [REPO], repo: REPO, now: NOW, run: gh.run, logPath, refresh: true });
  assert.deepEqual([same.posted, seenOf(same).why], [false, "unchanged"]);
});

test("two consecutive days above 0 file ONE incident through the failure ledger, once however often it runs", () => {
  const directory = scratch();
  const logPath = join(directory, FAILURE_LEDGER_FILE);
  const gh = seeded({ prs: [pr()], comments: [{ id: 5, body: dayBody("2026-10-10", 2) }] });
  const first = postApprovedUnqueued({ prs: [pr()], repos: [REPO], repo: REPO, now: NOW, run: gh.run, logPath });
  assert.equal(first.incidents, 1);
  postApprovedUnqueued({ prs: [pr()], repos: [REPO], repo: REPO, now: NOW + 2 * MIN, run: gh.run, logPath });
  postApprovedUnqueued({ prs: [pr()], repos: [REPO], repo: REPO, now: NOW + 4 * MIN, run: gh.run, logPath, refresh: true });
  const entries = ledgerIn(directory);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].classKey, APPROVED_UNQUEUED_KIND);
});

test("a 0 day between two days above 0 files nothing", () => {
  const directory = scratch();
  const gh = seeded({ prs: [pr()], comments: [{ id: 5, body: dayBody("2026-10-09", 2) }, { id: 6, body: dayBody("2026-10-10", 0) }] });
  const result = postApprovedUnqueued({ prs: [pr()], repos: [REPO], repo: REPO, now: NOW, run: gh.run, logPath: join(directory, FAILURE_LEDGER_FILE) });
  assert.equal(result.incidents, 0);
  assert.deepEqual(ledgerIn(directory), []);
});

test("a refused open-pull-request list posts nothing: not a 0", () => {
  const directory = scratch();
  const gh = seeded();
  const result = postApprovedUnqueued({ prs: null, repos: [REPO], repo: REPO, now: NOW, run: gh.run, logPath: join(directory, FAILURE_LEDGER_FILE) });
  assert.deepEqual([result.posted, seenOf(result).why], [false, "unread"]);
  assert.deepEqual(gh.writes(), []);
});

test("a merged read that is refused is `not read` in its repository's row, and the open half is still posted", () => {
  const directory = scratch();
  const gh = seeded({ prs: [pr()] });
  gh.held.failures.set("mergedWindowOf", new Error("gh refused: the merged read"));
  const result = postApprovedUnqueued({ prs: [pr()], repos: [REPO], repo: REPO, now: NOW, run: gh.run, logPath: join(directory, FAILURE_LEDGER_FILE) });
  assert.equal(result.posted, true);
  assert.match(gh.comments()[0].body, /\| o\/home \| unknown \| 0 of 0 \| not read/);
});

test("nothing it reads is changed: the only writes are the day's comment", () => {
  const directory = scratch();
  const prs = [pr(), pr({ number: 2, isDraft: true }), pr({ number: 3, labels: ["hold:worker-1"] })];
  const gh = seeded({ prs, merged: [merged(1, { approvedMin: 200, queuedMin: 190 })] });
  const pulls = JSON.stringify(gh.held.pulls.values().toArray());
  postApprovedUnqueued({ prs, repos: [REPO], repo: REPO, now: NOW, run: gh.run, logPath: join(directory, FAILURE_LEDGER_FILE) });
  assert.deepEqual(gh.writes().map((call) => call.op), ["postRowComment"]);
  assert.equal(JSON.stringify(gh.held.pulls.values().toArray()), pulls, "no pull request was merged, armed, commented on or labelled");
});
