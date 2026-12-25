// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the code host, the reviewer and the clock are injected fakes; nothing is spawned
/**
 * HEY-371: #2759. A pull request a review sends back while it is queued or armed is taken out of the merge queue, and so is one whose changed patch is being reviewed again.
 */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { test } from "node:test";
import { CHAIRMAN_LOGINS } from "../../review/review-trust.ts";
import { queueNote } from "../board-view/run-reason.ts";
import { loadSignals } from "../board-signals/store.ts";
import { followBoard } from "../followed-pulls/fixture.ts";
import { loadFollowed } from "../followed-pulls/store.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { startGreenReviewers } from "../pool-reviewers/pool-reviewers.ts";
import { pullDisarmRoute } from "../pull-routes/pull-disarm-route.ts";
import { REVIEWER_LOGIN, writeReviewerMemory } from "../reviewer-port/reviewer-port.ts";
import { holdNoteOf } from "./person.ts";
import type { ReviewStamp } from "./review.types.ts";
import { mergeHoldsPath, readHolds, writeHolds } from "./store.ts";

/** A test's run of one pull request: the board it drives over the code host's fakes. */
type Run = Awaited<ReturnType<typeof followBoard>>;

/** A review of a pull request, as a test posts it on the code host's fake. */
type Review = Run["pull"]["reviews"][number];

/** What a test's pushed pull request is given: reviews besides the approval, and the merge record it is in. */
type PushedOptions = Readonly<{ reviews?: Review[]; record?: NonNullable<Run["pull"]["record"]> }>;

const DAY = 24 * 60 * 60_000;
const TAKEN_OUT = `Taken out of the merge queue: ${REVIEWER_LOGIN} asked for changes at h2. It goes back in once a review approves`;
const KEPT_OUT = "Kept out of the merge queue while h2 is reviewed again";

const review = (state: string, commit: string, { at, author = REVIEWER_LOGIN }: ReviewStamp): Review => ({ author, state, commit, at, body: "The description is wrong. More." });
const approval = (commit: string, at = 100): Review => review("APPROVED", commit, { at });
const block = (commit: string, author?: string): Review => review("CHANGES_REQUESTED", commit, { at: 200, author });

const MERGE = { mergeable: "mergeable", mergeState: null, reviewDecision: null, armed: false, queued: false } as const;
const QUEUED = { merge: { ...MERGE, armed: true, queued: true } } as unknown as NonNullable<Run["pull"]["record"]>;
const ARMED = { merge: { ...MERGE, armed: true } } as unknown as NonNullable<Run["pull"]["record"]>;
const IDLE = { merge: MERGE } as unknown as NonNullable<Run["pull"]["record"]>;

/** Pull request 12, which no run opened, approved at `h1` and now at `h2`, on the way to merge as `record` says, with `reviews` besides the approval. */
const pushed = ({ reviews = [], record = QUEUED }: PushedOptions = {}): Promise<Run> => followBoard({ head: "h2", reviews: [approval("h1"), ...reviews], record });

/** A board whose pull request 12 is green at `h2` with nothing posted there, so a reviewer starts for it; `over` replaces parts of it. */
const rereviewed = (over: Partial<Run["pull"]> = {}): Promise<Run> => followBoard({ head: "h2", settled: true, reviews: [approval("h1")], record: ARMED, ...over });

/** The hold calls made for the pull request of `run` since the last read. */
const holds = (run: Run): boolean[] => run.host.queues.holds.splice(0).filter(({ url }) => url === run.url).map(({ on }) => on);
const sweep = async (run: Run): Promise<boolean[]> => { await run.sweep(); return holds(run); };
const items = (run: Run) => loadSignals(run.stateDir).filter(({ kind }) => kind === "review-hold-failed");

/** `run` after its verdict door refused a second verdict at `h2` over the block at `commit`, restarted so the board reads that. */
function refusedOver(run: Run, commit: string): Run {
  const memory = run.memory();
  memory.looks.set(`${run.url}@h2`, { at: 1, body: "", refusedOver: commit });
  writeReviewerMemory(run.file, memory);
  run.restartPool();
  return run;
}

test("HEY-371: sent back in the queue, a pull request of no run is taken out on one pass, and says why", async () => {
  const run = await takenOut(await pushed({ reviews: [block("h2")] }));
  assert.equal(holdNoteOf(run.stateDir, run.url), TAKEN_OUT);
  assert.deepEqual(await sweep(run), [], "a steady board makes no calls");
});

test("HEY-371: armed but not queued is taken out too, and through the read a delivery hints at", async () => {
  await takenOut(await pushed({ reviews: [block("h2")], record: ARMED }));
  const hinted = await pushed({ reviews: [block("h2")] });
  await hinted.pool.hintedReads().readPulls([hinted.url]);
  assert.deepEqual(holds(hinted), [true]);
});

test("HEY-371: a pull request that is neither queued nor armed is left alone", async () => {
  const run = await pushed({ reviews: [block("h2")], record: IDLE });
  assert.deepEqual([await sweep(run), readHolds(run.stateDir)[run.url]], [[], undefined]);
});

test("HEY-371: a block at an older head stays in, unless the verdict door refused a second verdict over it", async () => {
  const run = await pushed({ reviews: [block("h1")] });
  assert.deepEqual(await sweep(run), []);
  const refused = refusedOver(await pushed({ reviews: [block("h1")] }), "h1");
  await takenOut(refused);
});

test("HEY-371: an untrusted account's block does nothing, and a declared person's holds", async () => {
  const stranger = await pushed({ reviews: [block("h2", "a-stranger")] });
  assert.deepEqual(await sweep(stranger), []);
  const run = await takenOut(await pushed({ reviews: [block("h2", CHAIRMAN_LOGINS[0])] }));
  assert.match(String(holdNoteOf(run.stateDir, run.url)), new RegExp(`${CHAIRMAN_LOGINS[0]} asked for changes`));
});

test("HEY-371: a removal the code host refuses is on the card and in needs-you, and clears once it takes", async () => {
  const run = await pushed({ reviews: [block("h2")] });
  run.host.queues.holdRefusal = "HTTP 403";
  await run.sweep();
  const said = `${TAKEN_OUT}; could not be held from the queue (HTTP 403)`;
  assert.equal(holdNoteOf(run.stateDir, run.url), said);
  assert.deepEqual(items(run).map(({ reason, target }) => [reason.slice(reason.indexOf(": ") + 2), target]), [[said, run.url]]);
  assert.equal(run.items().find(({ kind }) => kind === "review-hold-failed")?.lane, "needs-you");
  run.host.queues.holdRefusal = null;
  await takenOut(run);
  assert.deepEqual(items(run), []);
});

test("HEY-371: a merge that beats the removal is told with its merge commit, for a day", async () => {
  const run = await pushed({ reviews: [block("h2")] });
  run.host.queues.holdRefusal = "HTTP 403";
  await run.sweep();
  Object.assign(run.pull, { state: "merged", ended: { mergeCommit: "abc1234def" } });
  await run.pool.releaseReviewers();
  await run.pool.releaseReviewers();
  assert.equal(items(run).length, 1);
  assert.match(items(run)[0].reason, /merged at abc1234def though \S+ asked for changes at h2/);
  run.clock.now += DAY - 1;
  await run.sweep();
  assert.equal(items(run).length, 1);
  run.clock.now += 1;
  await run.sweep();
  assert.deepEqual(items(run), []);
});

test("HEY-371: a merge before the board ever looked at the block is told when its reviewer is retired", async () => {
  const run = await rereviewed({ record: IDLE });
  await run.sweep();
  Object.assign(run.pull, { state: "merged", reviews: [approval("h1"), block("h2")], ended: { mergeCommit: "abc1234def" } });
  await run.pool.releaseReviewers();
  assert.match(items(run)[0]?.reason ?? "", /merged at abc1234def/);
});

/** A pull request taken out for a block at `h2` is let back in once `answer` is posted. */
async function assertLetBackInBy(answer: Review): Promise<void> {
  const run = await takenOut(await pushed({ reviews: [block("h2")] }));
  run.pull.reviews = [approval("h1"), answer];
  assert.deepEqual([await sweep(run), readHolds(run.stateDir)[run.url]], [[false], undefined], answer.state);
}

/** `run` after the sweep that took it out. */
async function takenOut(run: Run): Promise<Run> {
  assert.deepEqual(await sweep(run), [true]);
  return run;
}

test("HEY-371: approved again, it is let back in, and a dismissal at the head does the same", async () => {
  await assertLetBackInBy(approval("h2", 300));
  await assertLetBackInBy(review("DISMISSED", "h2", { at: 300 }));
});

test("HEY-371: a push alone does not end the hold, which survives a restart", async () => {
  const run = await takenOut(await pushed({ reviews: [block("h2")] }));
  run.pull.head = "h3";
  run.restartPool();
  assert.deepEqual(await sweep(run), []);
  assert.equal(readHolds(run.stateDir)[run.url]?.review?.head, "h2");
});

test("HEY-371: a re-review of a changed patch keeps an armed pull request out until it approves", async () => {
  const run = await takenOut(await rereviewed());
  assert.equal(holdNoteOf(run.stateDir, run.url), KEPT_OUT);
  run.pull.reviews = [approval("h1"), approval("h2", 300)];
  assert.deepEqual(await sweep(run), [false]);
});

test("HEY-371: an equal patch starts no reviewer and holds nothing", async () => {
  const run = await rereviewed({ patchIds: { h1: "p", h2: "p" } });
  assert.deepEqual([await sweep(run), run.startedOn()], [[], []]);
});

test("HEY-371: a review's hold and a hand hold end each on its own", async () => {
  const run = await pushed({ reviews: [block("h2")] });
  const byHand = { who: "Dan", at: "2026-12-24T14:00:00.000Z" };
  writeHolds(run.stateDir, { [run.url]: { key: "o/r#12", since: 1, forPerson: true, byHand } });
  await run.sweep();
  holds(run);
  run.pull.reviews = [approval("h1"), approval("h2", 300)];
  assert.deepEqual(await sweep(run), []);
  assert.deepEqual([readHolds(run.stateDir)[run.url]?.byHand, readHolds(run.stateDir)[run.url]?.review], [byHand, undefined]);
});

test("HEY-371: a round's hold stays when the review's ends", async () => {
  const run = await pushed({ reviews: [block("h2")] });
  const queue = run.fixture.store.get();
  run.fixture.store.set({ ...queue, entries: [{ ...queue.entries[0], review: [{ repo: "r", url: run.url }], outcome: { kind: "needs-human", reason: "r" } as never }] });
  writeHolds(run.stateDir, { [run.url]: { key: "NBF-1", since: 1 } });
  await run.sweep();
  holds(run);
  run.pull.reviews = [approval("h1"), approval("h2", 300)];
  assert.deepEqual(await sweep(run), []);
  assert.deepEqual(readHolds(run.stateDir)[run.url], { key: "NBF-1", since: 1 });
});

test("HEY-371: a closed pull request loses its hold, and nothing is told", async () => {
  const run = await takenOut(await pushed({ reviews: [block("h2")] }));
  run.pull.state = "closed";
  await run.pool.releaseReviewers();
  assert.deepEqual([holds(run), readHolds(run.stateDir)[run.url], items(run)], [[false], undefined, []]);
});

test("HEY-371: an unreadable record places and lifts nothing", async () => {
  const run = await pushed({ reviews: [block("h2")] });
  writeHolds(run.stateDir, {});
  writeFileSync(mergeHoldsPath(run.stateDir), "not json");
  assert.deepEqual(await sweep(run), []);
});

test("HEY-371: a followed pull request says the hold beside the review's first sentence", async () => {
  const run = await pushed({ reviews: [block("h2")] });
  await run.follow();
  await run.sweep();
  const look = loadFollowed(run.stateDir)[0].look;
  assert.equal(look?.problem?.words, `${REVIEWER_LOGIN} asks for changes: "The description is wrong."; ${TAKEN_OUT}`);
  assert.equal(look?.state, look?.problem?.words);
});

/** A followed, approved pull request the queue threw out, with `blocks` against its head, is asked to be queued `asks` times. */
async function assertAsksAfterEjection(blocks: Review[], asks: number): Promise<void> {
  const failed = { at: 101, reason: "failed_checks", actor: "github-merge-queue", groupCommit: "g" };
  const run = await followBoard({ head: "h2", settled: true, reviews: [approval("h2"), ...blocks], record: QUEUED, queue: { queued: false, removals: [failed] } });
  await run.follow();
  await run.sweep();
  assert.equal(run.host.stackMerges.requests.length, asks);
}

test("HEY-371: a followed pull request a review holds is not queued again after the queue throws it out", async () => {
  await assertAsksAfterEjection([], 1);
  await assertAsksAfterEjection([block("h2", CHAIRMAN_LOGINS[0])], 0);
});

test("HEY-371: a board with no reviewer ends every review's hold", async () => {
  const run = await takenOut(await pushed({ reviews: [block("h2")] }));
  await startGreenReviewers(boardWithoutReviewer(run, "off-required"));
  assert.deepEqual(holds(run), [], "a reviewer that is required and cannot start ends nothing");
  await startGreenReviewers(boardWithoutReviewer(run, "none"));
  assert.deepEqual([holds(run), readHolds(run.stateDir)[run.url]], [[false], undefined]);
});

/** The parts of the board of `run` a pass with no reviewer reads, in the reviewer state `reviewerState`. */
const boardWithoutReviewer = (run: Run, reviewerState: string): PoolContext =>
  ({ codeHost: run.host, reviewer: undefined, reviewerState, settings: { stateDir: run.stateDir }, store: run.fixture.store, now: () => 1 } as unknown as PoolContext);

test("HEY-371: a dismissal of the block at an earlier head lets it in, and one of another account's review does not", async () => {
  const run = await takenOut(await pushed({ reviews: [block("h2")] }));
  run.pull.head = "h3";
  run.pull.reviews = [approval("h1"), block("h2"), review("DISMISSED", "h3", { at: 300, author: CHAIRMAN_LOGINS[0] })];
  assert.deepEqual(await sweep(run), []);
  run.pull.reviews = [approval("h1"), review("DISMISSED", "h2", { at: 200 })];
  assert.deepEqual(await sweep(run), [false]);
});

test("HEY-371: a declared person's own approval ends their block", async () => {
  const [person] = CHAIRMAN_LOGINS;
  const run = await takenOut(await pushed({ reviews: [block("h2", person)] }));
  run.pull.head = "h3";
  run.pull.reviews = [...run.pull.reviews, review("APPROVED", "h3", { at: 300, author: person })];
  assert.deepEqual(await sweep(run), [false]);
});

test("HEY-371: a blocked pull request that is not on its way drops no snapshot of its repository", async () => {
  const run = await pushed({ reviews: [block("h2")], record: IDLE });
  await run.sweep();
  assert.deepEqual(run.host.calls.filter((call) => call === `refreshPull ${run.url}`), []);
});

test("HEY-371: a merge that cannot be read is told on a later pass", async () => {
  const run = await takenOut(await pushed({ reviews: [block("h2")] }));
  Object.assign(run.pull, { state: "merged", ended: { mergeCommit: "abc1234def" } });
  const { readPullMerge } = run.host;
  run.host.readPullMerge = async () => null;
  await run.pool.releaseReviewers();
  assert.deepEqual(items(run), []);
  run.host.readPullMerge = readPullMerge;
  await run.pool.releaseReviewers();
  assert.match(items(run)[0]?.reason ?? "", /merged at abc1234def/);
});

test("HEY-371: disarm puts a hand hold on top of a review's, though nothing is queued or armed", async () => {
  const run = await takenOut(await pushed({ reviews: [block("h2")] }));
  run.pull.record = IDLE;
  const dependencies = { codeHost: run.host, stateDir: run.stateDir, queue: () => run.fixture.store.get(), now: () => 1, repositories: async () => [run.repo], source: {} as never };
  const answer = await pullDisarmRoute(dependencies, { method: "POST", path: "/api/pulls/disarm", body: { pull: run.url, confirm: true } });
  assert.deepEqual([answer?.[0], readHolds(run.stateDir)[run.url]?.byHand !== undefined], [200, true]);
});

/** A queued round has the board read its repository's clone: a unit test starts no program, so that read fails here. */
const noGit = async (): Promise<string> => { throw new Error("this test runs no git"); };

/** Pull request 11 of the finished run NBF-1, queued, with the reviewer's block at its head, after the passes that take it out and start the round; `card` passes again and reads the run's queue note. */
async function ownPullSentBack() {
  const run = await followBoard({ record: IDLE, dependencies: { git: noGit } });
  const own = run.host.pullAt(run.ref.pr)!;
  Object.assign(own, { reviews: [block("h1")], record: QUEUED });
  const entry = () => run.fixture.store.get().entries[0];
  run.fixture.store.set({ ...run.fixture.store.get(), paused: true });
  const card = async (): Promise<string | null> => { await run.sweep(); await run.pool.watchFeedback(); return queueNote(entry() as never); };
  await card();
  return { run, own, entry, card };
}

async function endRoundSoItsTicketFilesGo(run: Run): Promise<void> {
  finishRound(run);
  await run.pool.watchFeedback();
}

/** Finishes the round that is queued for the first run of `run` again, as a worker that pushed nothing would. */
function finishRound(run: Run): void {
  const queue = run.fixture.store.get();
  run.fixture.store.set({ ...queue, entries: [{ ...queue.entries[0], phase: "finished" }] });
}

const OWN_TAKEN_OUT = TAKEN_OUT.replace("h2", "h1");

test("HEY-371: while the round a block asks for is queued, the pull request's review line on the card says why it left the queue", async () => {
  const { run, entry } = await ownPullSentBack();
  assert.equal(entry().phase, "queued");
  assert.ok(run.pool.pullReviews()[run.ref.pr]?.endsWith(`; ${OWN_TAKEN_OUT}`), run.pool.pullReviews()[run.ref.pr]);
  await endRoundSoItsTicketFilesGo(run);
});

test("HEY-371: the card of a finished run says why once, and the board's own removal is nobody's once it lifts", async () => {
  const { run, own, entry, card } = await ownPullSentBack();
  finishRound(run);
  assert.equal(await card(), OWN_TAKEN_OUT);
  assert.ok(!run.pool.pullReviews()[run.ref.pr]?.includes(OWN_TAKEN_OUT), "not said twice");
  Object.assign(own, { reviews: [approval("h1", 300)], queue: { queued: false, removals: [{ at: 301, reason: "manual", actor: "worker-bot", groupCommit: null }] } });
  assert.equal(await card(), null);
  assert.equal(entry().phase, "finished", "no round is started for the removal");
});
