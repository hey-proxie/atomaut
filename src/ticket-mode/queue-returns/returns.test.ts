/**
 * HEY-545: what is judged and kept of a removal, and the one put-back of a head, on their own.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import type { PullFeedback } from "../../plugins/contracts/code-host.ts";
import type { QueueFailure } from "../../plugins/contracts/code-host.types.ts";
import type { HoldEvent } from "../../plugins/contracts/code-host-rows.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { writeHolds } from "../merge-holds/store.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { judgeRemoval, keptReturn, returnToQueue, RETURN_RETRY_MS } from "./returns.ts";
import { keepQueueReturn, KEEP_MS, loadQueueReturns, queueReturnsPath } from "./store.ts";
import type { QueueReturn, ReturnAsk } from "./queue-returns.types.ts";
import { returnBlockedBy, toldOfReturn, unstartedCauseOf, unstartedWords, wasArmedAtEntry } from "./unstarted.ts";
import { ARMED_EVENTS, CAUSE, ejection, logOf, REAL, recordedFailure, RUN_URL, WORDS } from "./fixture.ts";

const URL = "https://github.com/hey-proxie/atomaut/pull/3070";
const HEAD = "b".repeat(40);
const NOW = Date.parse("2026-12-28T13:05:00Z");

const approved = (over: Partial<PullFeedback> = {}): PullFeedback => ({ head: HEAD, approvedAtHead: true, conflicting: false, failing: [], armed: false, queue: { queued: false, removals: [ejection(0)] }, ...over }) as PullFeedback;

/** A board with a state directory of its own, whose arm bot refuses with `refusal` when it is set. */
function board() {
  const state = { now: NOW, refusal: null as string | null, asked: 0 };
  const stateDir = temporaryDirectory("queue-returns-");
  const codeHost = {
    requestStackMerge: async () => {
      if (state.refusal !== null) throw new Error(state.refusal);
      state.asked += 1;
    },
  };
  const context = { codeHost, now: () => state.now, settings: { stateDir }, ownLogin: { value: null } } as unknown as PoolContext;
  return { context, state, stateDir };
}

type Board = ReturnType<typeof board>;

const judge = (on: Board, failure: QueueFailure | null, n = 0, head = HEAD) => {
  let reads = 0;
  return judgeRemoval(on.context, { url: URL, head, removal: ejection(n) }, async () => { reads += 1; return failure; }).then((judged) => ({ ...judged, reads }));
};

const answer = (on: Board, over: Partial<ReturnAsk> = {}) => returnToQueue({ context: on.context, url: URL, read: approved(), entry: keptReturn(on.context, URL, HEAD)!, lead: "ticketless:", ...over });

test("HEY-545: run 52299569802 is one GitHub could not start, though gate failed too; a step of ours failing is not", async () => {
  const recorded = await recordedFailure();
  assert.deepEqual(unstartedCauseOf(recorded), { jobs: ["suite (3)"], cause: CAUSE, runUrl: RUN_URL });
  assert.equal(unstartedWords(unstartedCauseOf(recorded)!), WORDS);
  assert.equal(unstartedCauseOf(REAL), null, "a job whose own step failed");
  assert.equal(unstartedCauseOf({ ...recorded, jobs: [...recorded.jobs, ...REAL.jobs] }), null, "one such job beside an unstarted one");
  assert.equal(unstartedCauseOf({ ...recorded, jobs: recorded.jobs.filter(({ name }) => name === "gate") }), null, "gate alone, with its own step failed");
  assert.equal(unstartedCauseOf({ ...recorded, jobs: [] }), null, "a run that names no failed job");
  const gateOnly = { ...recorded, jobs: [{ ...recorded.jobs[1]!, unstarted: { cause: null } }] };
  assert.deepEqual(unstartedCauseOf(gateOnly), { jobs: ["gate"], cause: null, runUrl: RUN_URL });
  const two = { jobs: ["suite (3)", "ui"], cause: null, runUrl: RUN_URL };
  assert.equal(unstartedWords(two), `GitHub could not start suite (3), ui (${RUN_URL})`);
});

test("HEY-545: a removal is judged once and kept, also across a restart, and an unread one is read again after 15 minutes", async () => {
  const on = board();
  assert.equal((await judge(on, null)).entry!.unread, true);
  assert.equal((await judge(on, await recordedFailure())).reads, 0, "not within the wait");
  on.state.now += RETURN_RETRY_MS;
  const second = await judge(on, await recordedFailure());
  assert.deepEqual([second.reads, second.entry!.unstarted!.jobs], [1, ["suite (3)"]]);
  on.state.now += RETURN_RETRY_MS;
  assert.equal((await judge({ ...on, context: { ...on.context } }, REAL)).reads, 0, "a judged removal is not read again");
  assert.equal((await judge(on, REAL, 1)).entry!.real, true, "a later removal is judged");
});

test("HEY-545: the put-back stays with its head through later removals, and a new head starts over", async () => {
  const on = board();
  await judge(on, await recordedFailure());
  assert.equal((await answer(on)).kind, "asked");
  assert.deepEqual((await judge(on, REAL, 1)).entry!.returned, { at: NOW, after: ejection(0).at });
  assert.equal((await judge(on, await recordedFailure(), 2, "c".repeat(40))).entry!.returned, undefined);
});

test("HEY-545: it is asked once; a later removal is said once and asks nothing", async () => {
  const on = board();
  await judge(on, await recordedFailure());
  const log = await logOf(() => answer(on));
  assert.match(log, new RegExp(`ticketless: hey-proxie/atomaut #3070 at bbbbbbbb: GitHub could not start suite \\(3\\): .*\\(${RUN_URL}\\); the arm bot was asked to queue it again`));
  assert.equal((await answer(on)).kind, "asked");
  await judge(on, await recordedFailure(), 1);
  const again = await logOf(async () => { assert.equal((await answer(on)).kind, "again"); });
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
  assert.equal(keptReturn(on.context, URL, HEAD)!.returned, undefined);
  on.state.refusal = null;
  assert.equal((await answer(on)).kind, "waiting");
  assert.equal(on.state.asked, 0);
  on.state.now += RETURN_RETRY_MS;
  assert.equal((await answer(on)).kind, "asked");
  assert.equal(on.state.asked, 1);
});

test("HEY-545: a pull request on its way, held, barred or no longer the board's is not asked for", async () => {
  const on = board();
  await judge(on, await recordedFailure());
  assert.equal((await answer(on, { read: approved({ queue: { queued: true, removals: [] } }) })).kind, "queued");
  assert.equal((await answer(on, { read: approved({ armed: true }) })).kind, "queued");
  assert.equal((await answer(on, { isStillOwed: () => false })).kind, "waiting");
  const barred = await answer(on, { barred: "it was not armed when it entered the queue" });
  assert.equal(barred.kind === "waiting" && barred.why, "it was not armed when it entered the queue");
  writeHolds(on.stateDir, { [URL]: { key: "HEY-1", byHand: { who: "the person", at: "2026-12-28T13:04:00Z" } } } as never);
  const held = await answer(on);
  assert.match(held.kind === "waiting" ? held.why : "", /held by the person \(taken out of the merge queue with disarm/);
  assert.equal(on.state.asked, 0);
});

test("HEY-545: a record that cannot be read or written puts nothing back", async () => {
  const on = board();
  writeFileSync(queueReturnsPath(on.stateDir), "{ not json");
  const log = await logOf(async () => { assert.equal((await judge(on, await recordedFailure())).entry, null); });
  assert.match(log, /cannot be read, so .* is not put back/);
  writeFileSync(queueReturnsPath(on.stateDir), "[]");
  assert.throws(() => loadQueueReturns(on.stateDir), /is not a record/);
  writeFileSync(queueReturnsPath(on.stateDir), "{}");
  mkdirSync(`${queueReturnsPath(on.stateDir)}.next`);
  const unwritten = await logOf(async () => { assert.equal((await judge(on, await recordedFailure())).entry, null); });
  assert.match(unwritten, /cannot be written, so .* is not put back/);
});

test("HEY-545: entries not looked at for 14 days are dropped at a write", () => {
  const stateDirectory = temporaryDirectory("queue-returns-");
  const entry = (at: number): QueueReturn => ({ head: HEAD, at, real: true });
  keepQueueReturn(stateDirectory, "old", { entry: entry(NOW - KEEP_MS - 1), now: NOW - KEEP_MS - 1 });
  keepQueueReturn(stateDirectory, "recent", { entry: entry(NOW - KEEP_MS), now: NOW - KEEP_MS });
  keepQueueReturn(stateDirectory, "new", { entry: entry(NOW), now: NOW });
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(queueReturnsPath(stateDirectory), "utf8"))), ["recent", "new"]);
});

test("HEY-545: what check_in says of a kept entry", () => {
  const unstarted = { jobs: ["suite (3)"], cause: CAUSE, runUrl: RUN_URL };
  const kept: QueueReturn = { head: HEAD, at: 1, unstarted };
  assert.equal(toldOfReturn({ head: HEAD, at: 1, real: true }), null);
  assert.equal(toldOfReturn(kept), WORDS);
  assert.equal(toldOfReturn({ ...kept, returned: { at: NOW, after: 1 } }), `${WORDS}; put back once at this head at 13:05Z`);
  assert.equal(toldOfReturn({ ...kept, at: 2, returned: { at: NOW, after: 1 } }), `${WORDS}; already put back once at this head, so it is left to you`);
  assert.equal(toldOfReturn({ ...kept, why: "it conflicts with its base" }), `${WORDS}; not put back: it conflicts with its base`);
});

test("HEY-545: armed at entry means turned on before it entered the queue and not turned off in between", () => {
  const event = (__typename: string): HoldEvent => ({ __typename });
  const [enabled, added, removed] = ARMED_EVENTS;
  assert.equal(wasArmedAtEntry(ARMED_EVENTS), true);
  for (const type of ["AutoSquashEnabledEvent", "AutoRebaseEnabledEvent"]) assert.equal(wasArmedAtEntry([event(type), added!]), true, type);
  assert.equal(wasArmedAtEntry([added!, removed!]), false, "queued by hand");
  assert.equal(wasArmedAtEntry([enabled!, event("AutoMergeDisabledEvent"), added!]), false);
  assert.equal(wasArmedAtEntry([event("AutoMergeDisabledEvent"), enabled!, added!]), true);
  assert.equal(wasArmedAtEntry([enabled!, added!, removed!, added!]), true);
  assert.equal(wasArmedAtEntry([added!, removed!, enabled!, event("AutoMergeDisabledEvent")]), false, "armed only after it entered");
  assert.equal(wasArmedAtEntry([enabled!]), false, "it never entered the queue");
});

test("HEY-545: the standing rules that stop a put-back", () => {
  assert.equal(returnBlockedBy(approved(), true), null);
  assert.equal(returnBlockedBy(approved(), false), "the code host cannot ask the arm bot");
  assert.equal(returnBlockedBy(approved({ fromFork: true }), true), "it comes from a fork");
  assert.equal(returnBlockedBy(approved({ approvedAtHead: false }), true), "it is not approved at this head");
  assert.equal(returnBlockedBy(approved({ failing: ["test"] }), true), "its own checks are red");
  assert.equal(returnBlockedBy(approved({ conflicting: true }), true), "it conflicts with its base");
});

test("HEY-545: a put-back of a pull request still looked at outlives 14 days", async () => {
  const on = board();
  await judge(on, await recordedFailure());
  await answer(on);
  for (let day = 0; day < 20; day += 2) {
    on.state.now += 2 * 24 * 60 * 60_000;
    keptReturn(on.context, URL, HEAD);
  }
  keepQueueReturn(on.stateDir, "another", { entry: { head: HEAD, at: on.state.now, real: true }, now: on.state.now });
  assert.equal(keptReturn(on.context, URL, HEAD)?.returned?.at, NOW);
});
