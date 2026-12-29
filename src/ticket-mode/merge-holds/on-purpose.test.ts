/**
 * HEY-561: A HOLD ON PURPOSE. The run asks for it in its ticket folder; the sweep takes it in; only the owner's release ends it, or the pull request merging or closing.
 */
import assert from "node:assert/strict";
import { appendFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { HEAD, NEW_HEAD, push, review } from "../../holds/person-hold.fixtures.ts";
import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { PullFeedback } from "../../plugins/contracts/code-host-pull-feedback.types.ts";
import type { PullRecord } from "../../plugins/contracts/code-host-pull-record.types.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { answerQueue } from "../pool-merge-queue/pool-merge-queue.ts";
import { appendHeldPull, readHeldPulls } from "../pull-opening/held-pulls.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { HELD_PULLS_FILE } from "../worker-files/run-file-names.ts";
import { withoutHeldJobs } from "./ask.ts";
import { isForSomeone, purposeHoldLine } from "./decide.ts";
import { isReviewHeld } from "./on-purpose.ts";
import { askRefusal, holdNoteOf, updateRefusal, watchPersonHolds } from "./person.ts";
import { withBoardHolds } from "./review.ts";
import { readHolds, writeHolds } from "./store.ts";
import { sweepMergeHolds } from "./sweep.ts";

const REPO = "hey-proxie/atomaut";
const URL = `https://github.com/${REPO}/pull/2603`;
const PR = { repo: "atomaut", url: URL };
const AT = "2026-12-29T05:00:00.000Z";
const LINE = "Held on purpose: waiting for the migration has run (held by the run). release_pr ends it";

const entry = (phase: string, kind: string | null = null): Entry =>
  ({ ticket: { key: "HEY-299" }, phase, review: [PR], ...(kind !== null && { outcome: { kind, prs: [PR], reason: "r" } }) }) as unknown as Entry;

/** A board whose one run is `first` and asked to hold its pull request; `pass` watches and sweeps, and answers the calls made to the code host's hold. */
function world(first: Entry = entry("running")) {
  const host = createFakeCodeHost();
  const seed = (record: Partial<PullRecord> = {}) => host.seedPull(REPO, 2603, { record: { head: HEAD, holdEvents: [], ...record } });
  seed();
  let entries = [first];
  const stateDirectory = temporaryDirectory("on-purpose-");
  const folder = join(stateDirectory, "tickets", "HEY-299");
  appendHeldPull(folder, { url: URL, held: true, reason: "the migration has run", who: null, at: AT });
  const context = { codeHost: host, store: { get: () => ({ entries }) as unknown as Queue }, settings: { stateDir: stateDirectory }, ownLogin: { value: null }, now: () => 5 } as unknown as PoolContext;
  return {
    host, ctx: context, stateDir: stateDirectory, folder, seed,
    set: (next: Entry[]) => { entries = next; },
    pass: async () => { await watchPersonHolds(context, entries.filter((each) => each.phase === "finished")); await sweepMergeHolds(context); return host.queues.holds.splice(0); },
  };
}

test("HEY-561: the sweep takes a run's hold into the record and puts the label on, and a steady board makes no more calls", async () => {
  const board = world();
  assert.deepEqual(await board.pass(), [{ url: URL, on: true }]);
  assert.deepEqual(readHolds(board.stateDir)[URL], { key: "HEY-299", since: 5, onPurpose: { reason: "the migration has run", who: null, at: AT } });
  assert.deepEqual(await board.pass(), []);
});

test("HEY-561: the record of a run with no round stays the hold's own, so it goes with the release", async () => {
  const board = world({ ticket: { key: "HEY-299" }, phase: "running" } as unknown as Entry);
  await board.pass();
  assert.equal(readHolds(board.stateDir)[URL]?.forPerson, true);
});

test("HEY-561: a refusal, the card and a branch update name the reason, and the hold is someone's", async () => {
  const board = world();
  await board.pass();
  assert.deepEqual([askRefusal(board.stateDir, URL), holdNoteOf(board.stateDir, URL), await updateRefusal(board.ctx, URL)], [LINE, LINE, LINE]);
  const held = present(readHolds(board.stateDir)[URL], "the hold");
  assert.equal(isForSomeone(held), true);
});

test("HEY-561: a push, a new review, a finished round and a run that ends leave the hold", async () => {
  const board = world();
  await board.pass();
  board.seed({ head: NEW_HEAD, holdEvents: [push(NEW_HEAD), review(NEW_HEAD)] });
  for (const next of [entry("running"), entry("finished", "reviewed"), entry("finished", "ready-pr")]) {
    board.set([next]);
    assert.deepEqual(await board.pass(), []);
  }
  assert.equal(readHolds(board.stateDir)[URL]?.onPurpose?.reason, "the migration has run");
});

test("HEY-561: once on record the hold does not need the run's file, and an unreadable line leaves the record's holds", async () => {
  const board = world();
  await board.pass();
  appendFileSync(join(board.folder, HELD_PULLS_FILE), "broken\n");
  assert.deepEqual(await board.pass(), []);
  rmSync(join(board.folder, HELD_PULLS_FILE));
  assert.deepEqual(await board.pass(), []);
  assert.ok(readHolds(board.stateDir)[URL]?.onPurpose);
});

test("HEY-561: a later line replaces the reason, and an older one does not", async () => {
  const board = world();
  await board.pass();
  appendHeldPull(board.folder, { url: URL, held: true, reason: "older", who: "Owner", at: "2026-12-28T00:00:00.000Z" });
  await board.pass();
  assert.equal(readHolds(board.stateDir)[URL]?.onPurpose?.reason, "the migration has run");
  appendHeldPull(board.folder, { url: URL, held: true, reason: "newer", who: "Owner", at: "2026-12-29T06:00:00.000Z" });
  await board.pass();
  assert.equal(readHolds(board.stateDir)[URL]?.onPurpose?.reason, "newer");
});

test("HEY-561: an approved, green held pull request is asked of no arm bot and answered with no merge note", async () => {
  const board = world(entry("finished", "ready-pr"));
  const approval = { author: "reviewer", state: "APPROVED" as const, at: AT, commit: HEAD, body: "", url: `${URL}#r1` };
  const gate = { name: "gate", status: "COMPLETED" as const, conclusion: "SUCCESS" as const, required: true, detailsUrl: null };
  board.seed({ checks: [gate], holdEvents: [review(HEAD)], reviews: [approval] });
  await board.pass();
  const read = { url: URL, read: { state: "open", head: HEAD, queue: { queued: false, removals: [] } } } as unknown as Parameters<typeof answerQueue>[2][number];
  const answer = await answerQueue(board.ctx, entry("finished", "ready-pr"), [read]);
  assert.deepEqual([board.host.stackMerges.requests, answer.heads[URL]?.note, answer.heads[URL]?.removals], [[], LINE, 0]);
  assert.equal("mergeNote" in answer && answer.mergeNote !== undefined, false);
});

test("HEY-561: a hold the host refused says so after the line, and is asked again", async () => {
  const board = world();
  board.host.queues.holdRefusal = "HTTP 403";
  await board.pass();
  assert.equal(holdNoteOf(board.stateDir, URL), `${LINE}; could not be held from the queue (HTTP 403)`);
  board.host.queues.holdRefusal = null;
  assert.deepEqual(await board.pass(), [{ url: URL, on: true }]);
});

test("HEY-561: a merged or closed pull request ends the hold, and the run's file says so, so it is not taken in again", async () => {
  const board = world(entry("finished", "ready-pr"));
  await board.pass();
  present(board.host.pullAt(URL), "the pull request at the address").state = "merged";
  board.seed({ state: "merged" });
  present(board.host.pullAt(URL), "the pull request at the address").state = "merged";
  await board.pass();
  assert.equal(readHolds(board.stateDir)[URL]?.onPurpose, undefined);
  assert.equal(readHeldPulls(board.folder).pulls.get(URL)?.held, false);
  await board.pass();
  assert.equal(readHolds(board.stateDir)[URL]?.onPurpose, undefined);
});

test("HEY-561: a held pull request reads as not reviewed, and checks red only for the hold label are left out", async () => {
  const board = world();
  assert.equal(isReviewHeld(board.ctx, URL), true, "from the run's file, before the sweep has taken it in");
  await board.pass();
  assert.equal(isReviewHeld(board.ctx, URL), true);
  assert.deepEqual(withBoardHolds(board.ctx, [[URL, "awaiting review at abc1234"]]), [[URL, "held on purpose, not reviewed until it is released"]]);
  assert.deepEqual(withBoardHolds(board.ctx, [[URL, "changes asked at abc1234"]]), [[URL, "changes asked at abc1234"]], "only a wait for a review is replaced");
  const red = { failing: ["deliberateRefusals", "tests"], failures: [{ name: "deliberateRefusals" }, { name: "tests" }] } as unknown as PullFeedback;
  assert.deepEqual(withoutHeldJobs(readHolds(board.stateDir)[URL], red).failing, ["tests"]);
});

test("HEY-561: a run's file that cannot be read holds the review of its own pull requests only", () => {
  const board = world();
  writeHolds(board.stateDir, {});
  rmSync(join(board.folder, HELD_PULLS_FILE));
  appendFileSync(join(board.folder, HELD_PULLS_FILE), "broken\n");
  assert.equal(isReviewHeld(board.ctx, URL), true);
  assert.equal(isReviewHeld(board.ctx, `https://github.com/${REPO}/pull/1`), false);
});

test("HEY-561: the line names who asked for the hold, and the run where nobody is named", () => {
  assert.match(purposeHoldLine({ reason: "the migration", who: "Dan", at: AT }), /\(held by Dan\)/);
  assert.match(purposeHoldLine({ reason: "the migration", who: null, at: AT }), /\(held by the run\)/);
});

test("HEY-561: a hold taken in for a pull request already merged is dropped by the sweep, and the run's file says so", async () => {
  const board = world();
  board.seed({ state: "merged" });
  present(board.host.pullAt(URL), "the pull request at the address").state = "merged";
  await board.pass();
  assert.equal(readHolds(board.stateDir)[URL], undefined);
  assert.equal(readHeldPulls(board.folder).pulls.get(URL)?.held, false);
});
