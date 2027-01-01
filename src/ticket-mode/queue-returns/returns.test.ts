/**
 * HEY-545: what is judged and kept of a removal, and the one put-back of a head, on their own.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { isUnreadable } from "../../lib/unreadable.ts";
import type { PullFeedback, QueueRemoval } from "../../plugins/contracts/code-host.ts";
import type { QueueFailure } from "../../plugins/contracts/code-host/merge-queue.types.ts";
import type { HoldEvent } from "../../plugins/contracts/code-host-rows/record-shapes.types.ts";
import { writeHolds } from "../merge-holds/store.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { readRemovalFailure } from "./asks.ts";
import { ARMED_EVENTS, CAUSE, ejection, logOf, REAL, recordedFailure, RUN_URL, WORDS } from "./fixture.ts";
import type { Looked } from "./fixture.types.ts";
import type { QueueReturn, ReturnAsk, ReturnOutcome } from "./queue-returns.types.ts";
import { judgeRemoval, keptReturn, RETURN_RETRY_MS, returnToQueue } from "./returns.ts";
import { changeQueueReturn, KEEP_MS, loadQueueReturns, queueReturnsPath } from "./store.ts";
import { toldOfReturn } from "./told.ts";
import { ownEjection, returnBlockedBy, unstartedCauseOf, unstartedWords, wasArmedAtEntry } from "./unstarted.ts";

const URL = "https://github.com/hey-proxie/atomaut/pull/3070";
const HEAD = "b".repeat(40);
const NOW = Date.parse("2026-12-28T13:05:00Z");

const approved = (over: Partial<PullFeedback> = {}): PullFeedback => ({ head: HEAD, approvedAtHead: true, conflicting: false, failing: [], armed: false, queue: { queued: false, removals: [ejection(0)] }, ...over }) as PullFeedback;

/** A board with a state directory of its own, whose arm bot refuses with `refusal` when it is set. */
function board() {
  const state = { now: NOW, refusal: null as string | null, asked: 0 };
  const stateDirectory = temporaryDirectory("queue-returns-");
  const codeHost = {
    requestStackMerge: async () => {
      if (state.refusal !== null) throw new Error(state.refusal);
      state.asked += 1;
    },
  };
  const context = { codeHost, now: () => state.now, settings: { stateDir: stateDirectory }, ownLogin: { value: null } } as unknown as PoolContext;
  return { context, state, stateDirectory };
}

type Board = ReturnType<typeof board>;

/** Judge a removal of the run `failure` on the board `on` and assert that nothing could be kept of it. */
async function assertUnkept(on: Board, failure: QueueFailure): Promise<void> {
  const judged = await judge(on, failure);
  assert.equal(judged.entry, undefined);
}

async function judge(on: Board, failure: QueueFailure | null, index = 0) {
  return judgeAt(on, { failure, index, head: HEAD });
}

async function judgeAt(on: Board, { failure, index, head }: Looked) {
  let reads = 0;
  const readRun = async () => { reads += 1; return failure; };
  const judged = await judgeRemoval(on.context, { url: URL, head, removal: ejection(index) }, readRun);
  return { ...judged, reads };
}

async function answer(on: Board, over: Partial<ReturnAsk> = {}) {
  const entry = await kept(on);
  return returnToQueue({ context: on.context, url: URL, read: approved(), entry: unstartedReturn(entry), spared: { words: WORDS }, lead: "ticketless:", ...over });
}

/** The kept `entry`, which is of a removal for jobs GitHub could not start. */
function unstartedReturn(entry: QueueReturn | undefined): QueueReturn {
  assert.ok(entry?.unstarted !== undefined);
  return entry;
}

/** What the board `on` keeps of the pull request at its head. */
async function kept(on: Board): Promise<QueueReturn | undefined> {
  const read = await keptReturn(on.context, URL, HEAD);
  assert.ok(!isUnreadable(read), "the kept return read from the queue");
  return read.entry;
}

/** Why `outcome` says the pull request is not put back. */
const whyOf = (outcome: ReturnOutcome): string => (outcome.kind === "waiting" ? outcome.why : outcome.kind);

test("HEY-545: run 52299569802 is one GitHub could not start, though gate failed too; a step of ours failing is not", async () => {
  const recorded = await recordedFailure();
  assert.deepEqual(unstartedCauseOf(recorded), { jobs: ["suite (3)"], cause: CAUSE, runUrl: RUN_URL });
  const unstartedCause = present(unstartedCauseOf(recorded), "the unstarted cause of the recorded failure");
  assert.equal(unstartedWords(unstartedCause), WORDS);
  assert.equal(unstartedCauseOf(REAL), null, "a job whose own step failed");
  assert.equal(unstartedCauseOf({ ...recorded, jobs: [...recorded.jobs, ...REAL.jobs] }), null, "one such job beside an unstarted one");
  assert.equal(unstartedCauseOf({ ...recorded, jobs: recorded.jobs.filter(({ name }) => name === "gate") }), null, "gate alone, with its own step failed");
  assert.equal(unstartedCauseOf({ ...recorded, jobs: [] }), null, "a run that names no failed job");
  const gateOnly = { ...recorded, jobs: [{ ...recorded.jobs[1], unstarted: { cause: null } }] };
  assert.deepEqual(unstartedCauseOf(gateOnly), { jobs: ["gate"], cause: null, runUrl: RUN_URL });
  const two = { jobs: ["suite (3)", "ui"], cause: null, runUrl: RUN_URL };
  assert.equal(unstartedWords(two), `GitHub could not start suite (3), ui (${RUN_URL})`);
});

test("HEY-545: a removal is judged once and kept, also across a restart, and an unread one is read again after 15 minutes", async () => {
  const on = board();
  const failure = await recordedFailure();
  const unread = await judge(on, null);
  assert.equal(present(unread.entry, "the return entry of the unread judgment").unread, true);
  const early = await judge(on, failure);
  assert.equal(early.reads, 0, "not within the wait");
  on.state.now += RETURN_RETRY_MS;
  const second = await judge(on, failure);
  assert.deepEqual([second.reads, present(present(second.entry, "the return entry of the second judgment").unstarted, "the unstarted record of the second judgment").jobs], [1, ["suite (3)"]]);
  on.state.now += RETURN_RETRY_MS;
  const restarted = await judge({ ...on, context: { ...on.context } }, REAL);
  assert.equal(restarted.reads, 0, "a judged removal is not read again");
  const later = await judge(on, REAL, 1);
  assert.equal(present(later.entry, "the return entry of the later judgment").real, true, "a later removal is judged");
});

test("HEY-545: the put-back stays with its head through later removals, and a new head starts over", async () => {
  const on = board();
  const failure = await recordedFailure();
  await judge(on, failure);
  const asked = await answer(on);
  assert.equal(asked.kind, "asked");
  const later = await judge(on, REAL, 1);
  assert.deepEqual(present(later.entry, "the return entry of the later judgment").returned, { at: NOW, after: ejection(0).at });
  const moved = await judgeAt(on, { failure, index: 2, head: "c".repeat(40) });
  assert.equal(present(moved.entry, "the return entry after the head moved").returned, undefined);
});

test("HEY-545: it is asked once; a later removal is said once and asks nothing", async () => {
  const on = board();
  await judge(on, await recordedFailure());
  const log = await logOf(() => answer(on));
  assert.ok(log.includes(`ticketless: hey-proxie/atomaut #3070 at bbbbbbbb: ${WORDS}; the arm bot was asked to queue it again`), log);
  const repeated = await answer(on);
  assert.equal(repeated.kind, "asked");
  const failure = await recordedFailure();
  await judge(on, failure, 1);
  const outcomes: string[] = [];
  const again = await logOf(async () => { outcomes.push(whyOf(await answer(on))); });
  assert.deepEqual(outcomes, ["again"]);
  assert.match(again, /already put back once at this head, so it is left to you/);
  assert.equal(await logOf(() => answer(on)), "");
  assert.equal(on.state.asked, 1);
});

test("HEY-545: a refused ask is taken back, kept and made again after 15 minutes", async () => {
  const on = board();
  await judge(on, await recordedFailure());
  on.state.refusal = "HTTP 502";
  const log = await logOf(() => answer(on));
  assert.match(log, /not queued again: the arm bot could not be asked \(HTTP 502\)/);
  const refused = await kept(on);
  assert.equal(present(refused, "the kept return after the refused ask").returned, undefined);
  on.state.refusal = null;
  const early = await answer(on);
  assert.equal(early.kind, "waiting");
  assert.equal(on.state.asked, 0);
  on.state.now += RETURN_RETRY_MS;
  const retried = await answer(on);
  assert.equal(retried.kind, "asked");
  assert.equal(on.state.asked, 1);
});

test("HEY-545: a pull request on its way, held, barred or no longer the board's is not asked for", async () => {
  const on = board();
  await judge(on, await recordedFailure());
  const queued = await answer(on, { read: approved({ queue: { queued: true, removals: [] } }) });
  const armed = await answer(on, { read: approved({ armed: true }) });
  const notOwed = await answer(on, { isStillOwed: () => false });
  assert.deepEqual([queued.kind, armed.kind, notOwed.kind], ["queued", "queued", "waiting"]);
  const barred = await answer(on, { barred: "it was not armed when it entered the queue" });
  assert.equal(whyOf(barred), "it was not armed when it entered the queue");
  writeHolds(on.stateDirectory, { [URL]: { key: "HEY-1", byHand: { who: "the person", at: "2026-12-28T13:04:00Z" } } } as never);
  const held = await answer(on);
  assert.match(whyOf(held), /held by the person \(taken out of the merge queue with disarm/);
  assert.equal(on.state.asked, 0);
});

test("HEY-545: a record that cannot be read or written puts nothing back", async () => {
  const on = board();
  const failure = await recordedFailure();
  writeFileSync(queueReturnsPath(on.stateDirectory), "{ not json");
  const log = await logOf(() => assertUnkept(on, failure));
  assert.match(log, /cannot be read, so .* is not put back/);
  writeFileSync(queueReturnsPath(on.stateDirectory), "[]");
  await assert.rejects(loadQueueReturns(on.stateDirectory), /is not a record/);
  writeFileSync(queueReturnsPath(on.stateDirectory), "{}");
  mkdirSync(`${queueReturnsPath(on.stateDirectory)}.next`);
  const unwritten = await logOf(() => assertUnkept(on, failure));
  assert.match(unwritten, /cannot be written, so .* is not put back/);
});

const entryAt = (at: number): QueueReturn => ({ head: HEAD, at, real: true });

/** Keep in `stateDirectory` a removal made at `at`, at that time, for the pull request named `name`. */
async function keep(stateDirectory: string, name: string, at: number): Promise<void> {
  await changeQueueReturn(stateDirectory, name, { change: () => entryAt(at), now: at });
}

test("HEY-545: entries not looked at for 14 days are dropped at a write", async () => {
  const stateDirectory = temporaryDirectory("queue-returns-");
  await keep(stateDirectory, "old", NOW - KEEP_MS - 1);
  await keep(stateDirectory, "recent", NOW - KEEP_MS);
  await keep(stateDirectory, "new", NOW);
  const written = readFileSync(queueReturnsPath(stateDirectory), "utf8");
  assert.deepEqual(Object.keys(JSON.parse(written)), ["recent", "new"]);
});

test("HEY-545: changes made at once are all kept", async () => {
  const stateDirectory = temporaryDirectory("queue-returns-");
  await Promise.all(["a", "b", "c"].map((name) => keep(stateDirectory, name, NOW)));
  const returns = await loadQueueReturns(stateDirectory);
  assert.deepEqual(Object.keys(returns), ["a", "b", "c"]);
});

test("HEY-545: what check_in says of a kept entry", () => {
  const unstarted = { jobs: ["suite (3)"], cause: CAUSE, runUrl: RUN_URL };
  const kept: QueueReturn = { head: HEAD, at: 1, unstarted };
  assert.equal(toldOfReturn({ head: HEAD, at: 1, real: true }, NOW), null);
  assert.equal(toldOfReturn(kept, NOW), WORDS);
  assert.equal(toldOfReturn({ ...kept, returned: { at: NOW, after: 1 } }, NOW), `${WORDS}; put back once at this head at 13:05Z`);
  assert.equal(toldOfReturn({ ...kept, at: 2, returned: { at: NOW, after: 1 } }, NOW), `${WORDS}; already put back once at this head, so it is left to you`);
  assert.equal(toldOfReturn({ ...kept, why: "it conflicts with its base" }, NOW), `${WORDS}; not put back: it conflicts with its base`);
});

const eventOf = (type: string): HoldEvent => ({ __typename: type });

test("HEY-545: armed at entry means turned on before it entered the queue and not turned off in between", () => {
  const [enabled, added, removed] = ARMED_EVENTS;
  const disabled = eventOf("AutoMergeDisabledEvent");
  assert.equal(wasArmedAtEntry(ARMED_EVENTS), true);
  for (const type of ["AutoSquashEnabledEvent", "AutoRebaseEnabledEvent"]) assert.equal(wasArmedAtEntry([eventOf(type), added]), true, type);
  assert.equal(wasArmedAtEntry([added, removed]), false, "queued by hand");
  assert.equal(wasArmedAtEntry([enabled, disabled, added]), false);
  assert.equal(wasArmedAtEntry([disabled, enabled, added]), true);
  assert.equal(wasArmedAtEntry([enabled, added, removed, added]), true);
  assert.equal(wasArmedAtEntry([added, removed, enabled, disabled]), false, "armed only after it entered");
  assert.equal(wasArmedAtEntry([enabled]), false, "it never entered the queue");
});

test("HEY-545: the standing rules that stop a put-back", () => {
  const asking = { requestStackMerge: async () => {} };
  const blocked = (over: Partial<PullFeedback>) => returnBlockedBy(approved(over), asking);
  assert.equal(blocked({}), null);
  assert.equal(returnBlockedBy(approved(), {}), "the code host cannot ask the arm bot");
  assert.equal(blocked({ fromFork: true }), "it comes from a fork");
  assert.equal(blocked({ approvedAtHead: false }), "it is not approved at this head");
  assert.equal(blocked({ failing: ["test"] }), "its own checks are red");
  assert.equal(blocked({ conflicting: true }), "it conflicts with its base");
});

test("HEY-545: a put-back of a pull request still looked at outlives 14 days", async () => {
  const on = board();
  const failure = await recordedFailure();
  await judge(on, failure);
  await answer(on);
  for (let day = 0; day < 20; day += 2) {
    on.state.now += 2 * 24 * 60 * 60_000;
    await keptReturn(on.context, URL, HEAD);
  }
  await keep(on.stateDirectory, "another", on.state.now);
  const entry = await kept(on);
  assert.equal(entry?.returned?.at, NOW);
});

test("HEY-545: a put-back claimed while another look reads the run, or decides not to ask, is not written over", async () => {
  const on = board();
  const failure = await recordedFailure();
  await judge(on, failure);
  const stale = await kept(on);
  const readRun = async () => {
    await answer(on);
    return failure;
  };
  await judgeRemoval(on.context, { url: URL, head: HEAD, removal: ejection(1) }, readRun);
  const judged = await kept(on);
  await returnToQueue({ context: on.context, url: URL, read: approved(), entry: unstartedReturn(stale), spared: { words: WORDS }, lead: "followed:", barred: "it is held" });
  const barred = await kept(on);
  assert.deepEqual([judged?.returned?.at, barred?.returned?.at, on.state.asked], [NOW, NOW, 1]);
});

test("HEY-545: only the queue's own removal for failed checks is one this answers", () => {
  const of = (over: Partial<QueueRemoval>) => ownEjection({ queued: false, removals: [{ ...ejection(0), ...over }] });
  assert.equal(of({})?.at, ejection(0).at);
  assert.equal(of({ actor: "a-person" }), null);
  assert.equal(of({ reason: "manual" }), null);
  assert.equal(ownEjection({ queued: false, removals: [] }), null);
});

test("HEY-545: two looks at once ask once, and a new head is asked for although the last one was put back", async () => {
  const on = board();
  const failure = await recordedFailure();
  await judge(on, failure);
  const [entry, other] = [await kept(on), await kept(on)];
  const ask = (of: QueueReturn) => returnToQueue({ context: on.context, url: URL, read: approved(), entry: of, spared: { words: WORDS }, lead: "ticketless:" });
  const both = await Promise.all([ask(unstartedReturn(entry)), ask(unstartedReturn(other))]);
  assert.deepEqual([both.map(({ kind }) => kind), on.state.asked], [["asked", "waiting"], 1]);
  const moved = "c".repeat(40);
  const next = await judgeAt(on, { failure, index: 2, head: moved });
  const asked = await ask(unstartedReturn(next.entry));
  assert.deepEqual([asked.kind, on.state.asked], ["asked", 2]);
});

test("HEY-545: a standing rule stops the ask and is said once, and an unwritable record asks nothing", async () => {
  const on = board();
  await judge(on, await recordedFailure());
  const conflicting = { read: approved({ conflicting: true }) };
  const first = await logOf(() => answer(on, conflicting));
  assert.match(first, /not queued again: it conflicts with its base/);
  assert.equal(await logOf(() => answer(on, conflicting)), "");
  mkdirSync(`${queueReturnsPath(on.stateDirectory)}.next`);
  const outcomes: string[] = [];
  const log = await logOf(async () => { outcomes.push(whyOf(await answer(on))); });
  assert.deepEqual([outcomes, on.state.asked], [["what was put back cannot be kept, or another look is asking"], 0]);
  assert.match(log, /cannot be written/);
});

test("HEY-545: a review's hold, and a person's hold that cannot be read, stop the ask", async () => {
  const on = board();
  await judge(on, await recordedFailure());
  writeHolds(on.stateDirectory, { [URL]: { key: "HEY-1", since: 1, review: { head: HEAD, by: "a-reviewer" } } });
  const reviewed = await answer(on);
  assert.match(whyOf(reviewed), /a-reviewer/);
  writeHolds(on.stateDirectory, {});
  const unread = { ...on.context, codeHost: { ...on.context.codeHost, readPullRecord: async () => null } } as PoolContext;
  const person = await answer(on, { context: unread });
  assert.deepEqual([whyOf(person), on.state.asked], ["whether a person holds it could not be read", 0]);
});

test("HEY-545: a run is not asked for without a merge group or a host that reads it", async () => {
  const read: string[] = [];
  const hosting = { codeHost: { readQueueFailure: async (url: string) => { read.push(url); return REAL; } } } as unknown as PoolContext;
  const none = { codeHost: {} } as unknown as PoolContext;
  const without = await readRemovalFailure(hosting, URL, { ...ejection(0), groupCommit: null });
  const unable = await readRemovalFailure(none, URL, ejection(0));
  assert.deepEqual([without, unable, read], [null, null, []]);
});

test("HEY-545: a record with an entry that is not one is not read", async () => {
  const stateDirectory = temporaryDirectory("queue-returns-");
  for (const text of ['{"a":null}', '{"a":[]}', '{"a":{"at":1}}', '{"a":{"head":"h"}}', "null"]) await assertNoRecord(stateDirectory, text);
});

test("HEY-545: a timeline that never shows it entering the queue says nothing of arming", () => {
  const [enabled] = ARMED_EVENTS;
  assert.equal(wasArmedAtEntry([enabled, enabled]), false);
});

/** Write `text` as the record in `stateDirectory` and assert that it is refused. */
async function assertNoRecord(stateDirectory: string, text: string): Promise<void> {
  writeFileSync(queueReturnsPath(stateDirectory), text);
  await assert.rejects(loadQueueReturns(stateDirectory), /is not a record/);
}

test("HEY-679: a look that read the record before the head spent its put-backs does not ask again", async () => {
  const on = board();
  const failure = await recordedFailure();
  await judge(on, failure);
  const stale = unstartedReturn(await kept(on));
  await changeQueueReturn(on.stateDirectory, URL, { now: on.state.now, change: (current) => (current === undefined ? undefined : { ...current, putBack: [1, 2], unstartedAsked: true }) });
  await returnToQueue({ context: on.context, url: URL, read: approved(), entry: stale, spared: { words: WORDS }, lead: "ticketless:" });
  assert.equal(on.state.asked, 0);
});
