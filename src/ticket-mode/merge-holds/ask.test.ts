// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the code host is the in-memory fake, the clock is injected and the state is a directory of the test's own
/**
 * HEY-404: which pull requests a run parked on a person keeps out of the merge queue, what ends that, and what the card says of it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { PullFeedback } from "../../plugins/contracts/code-host-pull-feedback.types.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { sessionAnswersPath } from "../session-asks/session-answers.ts";
import { withoutHeldJobs } from "./ask.ts";
import { holdNoteOf } from "./person.ts";
import { withBoardHolds } from "./review.ts";
import { readHolds, writeHolds } from "./store.ts";
import { reconcileAskHold, sweepMergeHolds } from "./sweep.ts";

const REPO = "hey-proxie/atomaut";
const URL = `https://github.com/${REPO}/pull/2830`;
const PR = { repo: "atomaut", url: URL };
const ASK = "run the comparison";
const AT = 7;
const OPEN_LINE = `Kept out of the merge queue until HEY-403's ask is answered: ${ASK}`;
const ANSWERED_LINE = "Kept out of the merge queue until HEY-403 pushes or ends its run: its ask was answered";

const session = (options: Readonly<Record<string, unknown>> = {}) => ({ kind: "session", ask: ASK, ...options });
const merged = { kind: "pullRequest", url: URL, until: "merged" };
const running = (waits: readonly object[], options: Readonly<Record<string, object>> = {}): Entry =>
  ({ ticket: { key: "HEY-403" }, phase: "running", opened: [PR], working: { reason: "r", at: AT, waits, ...options.note }, ...options.over }) as unknown as Entry;
const redCheck = (name: string) => ({ name, detailsUrl: null });
const roundOf = (waits: readonly object[]) => running(waits, { over: { review: [PR] } });
const finished = (outcome: object): Entry => ({ ticket: { key: "HEY-403" }, phase: "finished", opened: [PR], finishedAt: 9, outcome }) as unknown as Entry;
const stopped = (over: object = {}): Entry => finished({ kind: "needs-human", reason: "post the note", escalation: "outward", ...over });

/** A board over the run of `entry` that holds the pull request for {@link ASK}, whose head was read as `h1` while the ask was open. */
async function held(entry = running([session()])) {
  const board = world(entry);
  assert.deepEqual(await board.pass(), [true]);
  await board.read("h1");
  return board;
}

function world(entry: Entry) {
  const host = createFakeCodeHost();
  host.seedPull(REPO, 2830);
  let queue = { entries: [entry] } as unknown as Queue;
  const stateDirectory = temporaryDirectory("ask-holds-");
  const context = { codeHost: host, store: { get: () => queue }, settings: { stateDir: stateDirectory }, ownLogin: { value: null }, now: () => 5 } as unknown as PoolContext;
  const taken = () => host.queues.holds.splice(0).map(({ on }) => on);
  return {
    host, ctx: context, stateDir: stateDirectory,
    set: (next: Entry | null) => { queue = { entries: next === null ? [] : [next] } as unknown as Queue; },
    pass: async () => { await sweepMergeHolds(context); return taken(); },
    read: async (head: string) => { await reconcileAskHold(context, URL, head); return taken(); },
    answer: (at = AT) => writeAnswers(stateDirectory, JSON.stringify({ answers: [{ key: "HEY-403", ask: ASK, at, result: "done", answeredAt: 8 }] })),
    note: () => holdNoteOf(stateDirectory, URL),
  };
}

function writeAnswers(stateDirectory: string, text: string): void {
  mkdirSync(dirname(sessionAnswersPath(stateDirectory)), { recursive: true });
  writeFileSync(sessionAnswersPath(stateDirectory), text);
}

test("HEY-404: a parked first run holds the pull request it opened, once, and says which ask", async () => {
  const board = await held();
  assert.equal(board.note(), OPEN_LINE);
  assert.equal(sweepMergeHolds(board.ctx), null, "a steady board makes no calls");
  assert.deepEqual(withBoardHolds(board.ctx, [[URL, "waiting on the review"]]), [[URL, `waiting on the review; ${OPEN_LINE}`]]);
});

test("HEY-404: a marked ask holds nothing, and beside an unmarked one the pull request is held", async () => {
  const marked = world(running([session({ holdsMerge: false })]));
  assert.deepEqual(await marked.pass(), []);
  const both = world(running([session({ ask: "after merge", holdsMerge: false }), session()]));
  assert.deepEqual(await both.pass(), [true]);
  assert.equal(both.note(), OPEN_LINE);
});

test("HEY-404: a run that says since that the ask does not concern the pull request lets it go", async () => {
  const board = await held();
  board.set(running([session({ holdsMerge: false })]));
  assert.deepEqual(await board.pass(), [false]);
});

test("HEY-404: a push after the answer lifts the hold while the run still runs, and a push before it does not", async () => {
  const board = await held();
  assert.deepEqual(await board.read("h2"), [], "pushed while the ask is open");
  board.answer();
  assert.deepEqual(await board.pass(), [], "the answer alone lifts nothing");
  assert.equal(board.note(), ANSWERED_LINE);
  assert.deepEqual(await board.read("h2"), [], "the head recorded while open");
  assert.deepEqual(await board.read("h3"), [false]);
  assert.deepEqual([readHolds(board.stateDir), await board.pass()], [{}, []]);
});

test("HEY-404: after the answer, a run that waits for nothing but the merge is let go; with another wait beside it, it is not", async () => {
  const board = await held();
  board.set(running([merged]));
  assert.deepEqual(await board.pass(), [], "not before the answer");
  board.answer();
  board.set(running([merged, { kind: "fleetJob", id: "fj-1" }]));
  assert.deepEqual(await board.pass(), []);
  board.set(running([merged]));
  assert.deepEqual(await board.pass(), [false]);
});

test("HEY-404: a run woken late with no answer keeps the hold, and takes the new declaration's at", async () => {
  const board = await held();
  board.set(running([session()], { note: { woke: { at: 8, why: "late" } } }));
  assert.deepEqual(await board.pass(), []);
  board.set(running([session()], { note: { at: 20 } }));
  await board.pass();
  assert.deepEqual(readHolds(board.stateDir)[URL].ask, { text: ASK, at: 20 });
});

test("HEY-404: a push made before a later declaration is not counted as one after its answer", async () => {
  const board = await held();
  board.set(running([session()], { note: { at: 20 } }));
  await board.pass();
  board.answer(20);
  await board.pass();
  assert.deepEqual(await board.read("h2"), [], "h2 may be from before the second declaration");
  assert.deepEqual(await board.read("h3"), [false]);
});

test("HEY-404: a Retry, which forgets what the first run opened, does not let it go", async () => {
  const board = await held(stopped());
  board.set({ ticket: { key: "HEY-403" }, phase: "queued" } as unknown as Entry);
  assert.deepEqual(await board.pass(), []);
  assert.ok(readHolds(board.stateDir)[URL].ask !== undefined);
});

test("HEY-404: an ask its run let go of unanswered keeps the hold, and the card says it was never answered", async () => {
  const board = await held();
  board.set(finished({ kind: "crashed", reason: "r" }));
  assert.deepEqual(await board.pass(), []);
  assert.equal(board.note(), "Kept out of the merge queue until a run of HEY-403 ends ready-pr or reviewed: its ask was never answered");
});

test("HEY-404: a record a review made under the pull request's name becomes the parked run's, so its answer finds the run", async () => {
  const board = world(running([session()]));
  writeHolds(board.stateDir, { [URL]: { key: "atomaut#2830", since: 1, forPerson: true, review: { head: "h1", by: null } } });
  await board.pass();
  board.answer();
  await board.pass();
  assert.deepEqual([readHolds(board.stateDir)[URL].key, readHolds(board.stateDir)[URL].ask?.answered], ["HEY-403", true]);
});

test("HEY-404: a run parked on a person holds until it pushes after that stop is over", async () => {
  const board = await held(stopped());
  assert.equal(board.note(), "Kept out of the merge queue until HEY-403's ask is answered: post the note");
  board.set(running([]));
  assert.deepEqual(await board.pass(), [], "a resumed run has not pushed yet");
  assert.equal(board.note(), ANSWERED_LINE);
  assert.deepEqual(await board.read("h2"), [false]);
});

test("HEY-404: a stop that names no item of the escalation list, or is marked, holds nothing", async () => {
  assert.deepEqual(await world(stopped({ escalation: undefined })).pass(), []);
  assert.deepEqual(await world(stopped({ holdsMerge: false })).pass(), []);
});

test("HEY-404: the hold goes when the ticket leaves the queue or the run ends with a result", async () => {
  const gone = await held();
  gone.set(null);
  assert.deepEqual(await gone.pass(), [false]);
  const done = await held();
  done.set(finished({ kind: "ready-pr", prs: [PR] }));
  assert.deepEqual(await done.pass(), [false]);
});

test("HEY-404: a review round parked only on marked asks holds nothing, and any other wait beside them keeps the round's hold", async () => {
  const marked = session({ holdsMerge: false });
  const board = world(roundOf([]));
  board.set({ ...roundOf([]), working: undefined });
  assert.deepEqual(await board.pass(), [true]);
  board.set(roundOf([marked]));
  assert.deepEqual(await board.pass(), [false]);
  board.set(roundOf([marked, { kind: "fleetJob", id: "fj-1" }]));
  assert.deepEqual(await board.pass(), [true]);
});

test("HEY-404: a person's hold beside the ask's stays when the ask's ends", async () => {
  const board = await held();
  writeHolds(board.stateDir, { [URL]: { ...readHolds(board.stateDir)[URL], byHand: { who: null, at: "2026-12-25T15:00:00Z" } } });
  board.set(finished({ kind: "ready-pr", prs: [PR] }));
  assert.deepEqual(await board.pass(), []);
  assert.equal(readHolds(board.stateDir)[URL].ask, undefined);
});

test("HEY-404: a hold the code host refused says so and is asked again", async () => {
  const board = world(running([session()]));
  board.host.queues.holdRefusal = "HTTP 403";
  await board.pass();
  assert.equal(board.note(), `${OPEN_LINE}; could not be held from the queue (HTTP 403)`);
  board.host.queues.holdRefusal = null;
  assert.deepEqual(await board.pass(), [true]);
  assert.equal(board.note(), OPEN_LINE);
});

test("HEY-404: a head that moves under a finished run is the board's update from the base, not the run's push", async () => {
  const board = await held();
  board.answer();
  board.set(finished({ kind: "crashed", reason: "r" }));
  await board.pass();
  assert.deepEqual([await board.read("h2"), board.note()], [[], ANSWERED_LINE]);
});

test("HEY-404: answers that cannot be read place and lift nothing", async () => {
  const fresh = world(running([session()]));
  writeAnswers(fresh.stateDir, "not json");
  assert.deepEqual([await fresh.pass(), readHolds(fresh.stateDir)], [[], {}]);
  const board = await held();
  writeAnswers(board.stateDir, "not json");
  board.set(null);
  assert.deepEqual(await board.pass(), []);
});

test("HEY-404: the checks an ask's hold turns red are no trouble of the worker's, and every other red check still is", () => {
  const read = { failing: ["gate", "deliberateRefusals", "ts"], failures: [redCheck("gate"), redCheck("ts")] } as unknown as PullFeedback;
  const excused = withoutHeldJobs({ key: "HEY-403", since: 1, ask: { text: ASK, at: AT } }, read);
  assert.deepEqual([excused.failing, excused.failures], [["ts"], [redCheck("ts")]]);
  assert.equal(withoutHeldJobs({ key: "HEY-403", since: 1 }, read), read);
});
