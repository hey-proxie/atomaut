// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the code host, the reviewer, the paperwork read and the clock are all injected fakes; nothing is spawned
/** HEY-417: a watch that drops the reviewer's lines marks nothing as asked, so a later watch asks again. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeReviewer } from "../../plugins/fakes/reviewer.ts";
import type { PaperworkAnswer } from "../paperwork/command-read.types.ts";
import { readTold } from "../paperwork/told.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { settled } from "../pool/standoff/pool-standoff-fixture.ts";
import type { Entry, Outcome } from "../queue/queue-entries-and-outcomes.ts";
import { respond } from "../queue/queue-transitions.ts";
import type { AfterRead, Board, BoardOptions, ReadCount } from "./pool-watch-dropped-ask.types.ts";
import { loadReviewerGate, readReviewerMemory, REVIEWER_LOGIN, reviewerMemoryPath } from "../reviewer-port/reviewer-port.ts";

const HEAD = "a".repeat(40);
const START = 100 * 60_000;
const REQUESTED = "requested changes on";
const PAPERWORK = "piece of paperwork";

/** What the reviewer and the board keep for a head that was never asked. */
const NOTHING = { resumed: false, blockAsked: undefined, told: 0 };

const feedbackOf = ({ fixture }: Board): string => fixture.entry("NBF-1").feedback ?? "";

test("POSITIVE CONTROL: a watch with nothing in its way queues the requested changes and marks them", async () => {
  const run = await board();
  await watch(run);
  assert.ok(feedbackOf(run).includes(REQUESTED), feedbackOf(run));
  assert.equal(asked(run).resumed, true);
});

test("POSITIVE CONTROL: a watch with nothing in its way queues the paperwork, marks its block and records it told", async () => {
  const run = await board({ paperwork: true });
  await watch(run);
  assert.ok(feedbackOf(run).includes(PAPERWORK), feedbackOf(run));
  assert.deepEqual(asked(run), { resumed: false, blockAsked: run.clock.ms, told: 1 });
});

test("requested changes dropped by a Respond during the reviewer's read are asked by a later watch", async () => {
  const run = await board();
  afterRead(run, { nth: 1, act: pressRespond(run) });
  await watch(run);
  assert.ok(!feedbackOf(run).includes(REQUESTED), feedbackOf(run));
  assert.deepEqual(asked(run), NOTHING);
  await assertAskedOnce(run, REQUESTED);
});

test("paperwork dropped by a Respond during the reviewer's read is asked by a later watch", async () => {
  const run = await board({ paperwork: true });
  afterRead(run, { nth: 1, act: pressRespond(run) });
  await watch(run);
  assert.ok(!feedbackOf(run).includes(PAPERWORK), feedbackOf(run));
  assert.deepEqual(asked(run), NOTHING);
  await assertAskedOnce(run, PAPERWORK);
  assert.deepEqual(asked(run), { resumed: false, blockAsked: START + 60_000, told: 1 });
});

test("a Respond during the last read before the queueing marks nothing, and a later watch asks", async () => {
  const last = await readsOfAWatch();
  const run = await board();
  const reads = afterRead(run, { nth: last, act: pressRespond(run) });
  await watch(run);
  assert.equal(reads(), last);
  assert.ok(!feedbackOf(run).includes(REQUESTED), feedbackOf(run));
  assert.deepEqual(asked(run), NOTHING);
  await assertAskedOnce(run, REQUESTED);
});

test("a run that stops being watched during the last read before the queueing gets no round and no mark", async () => {
  const last = await readsOfAWatch();
  const run = await board();
  const reads = afterRead(run, { nth: last, act: () => change(run, { outcome: { kind: "needs-human", reason: "a question" } as Outcome }) });
  await watch(run);
  assert.equal(reads(), last);
  assert.equal(run.fixture.entry("NBF-1").phase, "finished");
  assert.equal(feedbackOf(run), "");
  assert.deepEqual(asked(run), NOTHING);
});

/**
 * How many reads of the review state one watch of an untouched board makes: the last is the one for the standing findings, just before the round is queued.
 */
async function readsOfAWatch(): Promise<number> {
  const control = await board();
  const reads = afterRead(control, { nth: 0, act: () => {} });
  await watch(control);
  return reads();
}

/** A finished run NBF-1 holding pull request 1, whose head has requested changes, or with `paperwork` a miss that holds its reviewer back. The queue is paused, so a round stays queued. */
async function board({ paperwork = false }: BoardOptions = {}): Promise<Board> {
  await loadReviewerGate();
  const clock = { ms: START };
  const fixture = poolFixture({ keys: ["NBF-1"], tickets: { reviewer: "atomic", drafts: false }, now: () => clock.ms });
  const host = createFakeCodeHost("worker-bot");
  const { url } = host.seedPull("a11ign/nbl-ui-netbox", 1, { head: HEAD, settled: true, trust: "inside" });
  if (!paperwork) host.pullAt(url)!.reviews = [{ author: REVIEWER_LOGIN, state: "CHANGES_REQUESTED", commit: HEAD, at: START, body: "Too big." }];
  const reviewer = createFakeReviewer();
  await reviewer.load();
  const outcome = { kind: "ready-pr", prs: [{ repo: "nbl-ui-netbox", url }] } as Outcome;
  const queue = fixture.store.get();
  fixture.store.set({ ...queue, paused: true, entries: [{ ...queue.entries[0], phase: "finished", finishedAt: START, outcome, pullStates: { [url]: "open" } }] });
  const misses = paperwork ? [{ kind: "region" as const, what: "a line is missing", add: "Outside-Region: src/a.ts — <reason>" }] : [];
  const read = async (): Promise<PaperworkAnswer> => ({ head: HEAD, misses, unchecked: [] });
  const pool = fixture.restart({ codeHost: host, reviewer, paperwork: read });
  await pool.reviewNewHeads();
  return { clock, host, url, outcome, fixture, pool };
}

/**
 * Runs `act` once, after the `nth` read of a pull request's review state from now, and answers how many reads there were.
 * @param run the board whose code host is read
 * @param after which read to run after, and what to run
 * @param after.nth the read, counted from 1
 * @param after.act what to run
 */
function afterRead(run: Board, { nth, act }: AfterRead): ReadCount {
  const { host } = run;
  const read = host.readReviewState.bind(host);
  let reads = 0;
  host.readReviewState = async (url) => {
    const state = await read(url);
    reads += 1;
    if (reads === nth) act();
    return state;
  };
  return () => reads;
}

const pressRespond = ({ fixture, clock }: Board) => () => fixture.store.set(respond(fixture.store.get(), "NBF-1", { now: clock.ms }));

/**
 * The watch after the Respond's round ends asks for `line` once, and the one after that nothing more.
 * @param run the board
 * @param line what the round's feedback names
 */
async function assertAskedOnce(run: Board, line: string): Promise<void> {
  endRound(run);
  await watch(run);
  assert.equal(run.fixture.entry("NBF-1").phase, "queued");
  assert.ok(feedbackOf(run).includes(line), feedbackOf(run));
  endRound(run);
  await watch(run);
  assert.equal(run.fixture.entry("NBF-1").phase, "finished", "asked nothing more");
}

/**
 * Ends the round the run was handed, at the same head, with the pull request it had.
 * @param run the board
 */
function endRound(run: Board): void {
  const { clock, outcome } = run;
  clock.ms += 60_000;
  change(run, { phase: "finished", finishedAt: clock.ms, outcome });
}

/**
 * Changes the entry of the run, as something beside the watch does.
 * @param run the board
 * @param run.fixture where its queue is
 * @param to what the entry becomes
 */
function change({ fixture }: Board, to: Partial<Entry>): void {
  const queue = fixture.store.get();
  fixture.store.set({ ...queue, entries: [{ ...queue.entries[0], ...to }] });
}

async function watch({ pool }: Board): Promise<void> {
  await pool.watchFeedback();
  await settled();
}

/**
 * What is kept as asked of the head of the run: the requested changes answered, the block's time, and the paperwork sets told.
 * @param run the board
 * @param run.fixture where the board's state is
 * @param run.url the pull request's address
 */
function asked({ fixture, url }: Board) {
  const { stateDir } = fixture.settings;
  const { memory } = readReviewerMemory(reviewerMemoryPath(stateDir));
  const key = `${url}@${HEAD}`;
  return { resumed: memory.resumed.has(key), blockAsked: memory.reposts.get(key)?.blocked?.asked, told: readTold(stateDir)[url]?.sets.length ?? 0 };
}
