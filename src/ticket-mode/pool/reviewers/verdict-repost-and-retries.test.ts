/**
 * The host's own programs are named in protected-paths.json, where the hook refuses a worker's write to them.
 * The transcript of a session is found by its session id, not by the project folder it is filed under.
 * A worker mid-turn can wait on a prompt while its pane quotes the trust dialog for its own folder, which a restarted pool could misread.
 * Herdr has a service, and a machine without one spawns the server directly, so the session's server is started with no systemd-run.
 * The stop hook judges an outcome file stale by its time, so a file written before the run parked is refused at a stop.
 * A test holding a blockers read must not wait with `settled()`, since that waits for this very read.
 * The runs a tick starts are listed working, so the extra passes it takes to start them do not read them as gone.
 * The tracker read is what re-reads a waiting run's blockers, so a branch's push is seen on the next read, as on the server's cadence.
 * A pane that cannot be read leaves the idle clock to decide alone: with a shell shown on it the run would be waiting.
 * The stop hook records the question a Grill turn ended with, beside the outcome file the agent did not write.
 */
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- herdr, git, Linear and the clock are all injected; nothing is spawned
import { test } from "node:test";
import assert from "node:assert/strict";
import { recordVerdictNotPosted } from "../../queue/queue-transitions.ts";
import { firingWaits, unroutedWaits } from "../../unrouted-waits/detect.ts";
import { REVIEWER_LOGIN, readReviewerMemory, reviewerMemoryPath, type ReviewerPort, type ReviewerRef, writeReviewerMemory } from "../../reviewer-port/reviewer-port.ts";
import type { Repost } from "../../reviewer-port/reviewer-memory-file.types.ts";
import { MAX_REPOST_ATTEMPTS, VERDICT_RETRY_MS } from "../../pool-reviewers/pool-reviewers.ts";
import { unpostedReviewer, reviewOn, watched } from "../fixtures/tracker-and-writer-fixture.test.support.ts";
import { readyRun, ghFor, feedbackPull, REVIEWING, roundStarted, reviewedRun } from "../fixtures/pull-and-reviewer-fixture.test.support.ts";
import { approvedPr } from "../fixtures/run-setup-fixture.test.support.ts";
import type { AtTime } from "./verdict-repost-and-retries.types.ts";

/** The pool's view of the verdict NBF-1's pull request is missing, which is what each test below starts from: no review by the reviewer at `h1`. */
const NOT_POSTED = "verdict not posted";
/** What the run says after the reason, at the readied run's clock of 100 ms past the epoch: the retry fifteen minutes on (A11-485). */
const RETRY_AT_00_15 = "; the pool starts a fresh reviewer for it at 00:15 UTC";

test("a reviewer that ended with its verdict file written and no review at its head has the file posted again, once, and nothing more once it is on the pull request", async () => {
  const reviews: unknown[] = [];
  const made = unpostedReviewer({ reposts: [{ posted: true }] });
  const context = await readyRun(ghFor({ 1: feedbackPull({ reviews }) }), { tickets: REVIEWING, reviewerPort: made.port });
  await context.pool.watchFeedback();
  await roundStarted();
  assert.deepEqual(made.starts.map((ref) => ref.head), ["h1"], "the reviewer for h1 is started");
  assert.deepEqual(made.posts, [], "a reviewer started in this watch is not judged before it has begun");
  await context.pool.watchFeedback();
  await roundStarted();
  assert.deepEqual(made.posts, [{ ref: { pr: approvedPr.url, head: "h1" }, file: "/work/verdict-1.md" }], "the verdict file is posted again");
  reviews.push(reviewOn(REVIEWER_LOGIN, "APPROVED", "h1"));
  await context.pool.watchFeedback();
  await roundStarted();
  assert.equal(made.posts.length, 1, "a review at the head is on the pull request: nothing is posted again");
  assert.equal(context.entry("NBF-1").verdictNotPosted, undefined, "and nothing is said of the run");
});

test("a repost refused once and posted on the next watch leaves exactly one posting, and the attempts are forgotten once the review is on the pull request", async () => {
  const reviews: unknown[] = [];
  const made = unpostedReviewer({ reposts: [{ refusal: "the reviewer App token could not be minted: no key", final: false }, { posted: true }] });
  const context = await readyRun(ghFor({ 1: feedbackPull({ reviews }) }), { tickets: REVIEWING, reviewerPort: made.port });
  for (let watch = 0; watch < 3; watch += 1) {
    await context.pool.watchFeedback();
    await roundStarted();
  }
  assert.equal(made.posts.length, 2, "one refused and one posted");
  assert.equal(context.entry("NBF-1").verdictNotPosted, undefined, "one refusal is not yet something to say on the run");
  assert.equal(readReviewerMemory(reviewerMemoryPath(context.settings.stateDir)).memory.reposts.get(`${approvedPr.url}@h1`)?.attempts, 2, "the attempts are remembered on disk");
  reviews.push(reviewOn(REVIEWER_LOGIN, "APPROVED", "h1"));
  await context.pool.watchFeedback();
  await roundStarted();
  assert.equal(readReviewerMemory(reviewerMemoryPath(context.settings.stateDir)).memory.reposts.size, 0, "and forgotten once the review is on the pull request");
});

test("three refusals surface `verdict not posted: <reason>` on the run, and nothing is posted again, even after a restart", async () => {
  const reason = "the reviewer App token could not be minted: no key file at /keys/reviewer.pem (exit 1)";
  const made = unpostedReviewer({ reposts: [1, 2, 3].map(() => ({ refusal: reason, final: false })) });
  const context = await readyRun(ghFor({ 1: feedbackPull() }), { tickets: REVIEWING, reviewerPort: made.port });
  for (let watch = 0; watch < 4; watch += 1) {
    await context.pool.watchFeedback();
    await roundStarted();
  }
  assert.equal(made.posts.length, 3, "three attempts, and no more");
  assert.equal(context.entry("NBF-1").verdictNotPosted, `${NOT_POSTED}: ${reason}${RETRY_AT_00_15}`, "the third refusal is said on the run, with when the pool tries again");
  await context.restart().watchFeedback();
  await roundStarted();
  assert.equal(made.posts.length, 3, "a restarted pool does not reset the attempts");
  assert.equal(context.entry("NBF-1").verdictNotPosted, `${NOT_POSTED}: ${reason}${RETRY_AT_00_15}`, "and the run keeps saying it");
});

test("a verdict the door refuses for good is said at once, and is not posted again", async () => {
  const reason = "#7 already has a review at an equal patch: APPROVED at 2026-10-16T10:00:00Z";
  const made = unpostedReviewer({ reposts: [{ refusal: reason, final: true }] });
  const context = await readyRun(ghFor({ 1: feedbackPull() }), { tickets: REVIEWING, reviewerPort: made.port });
  await context.pool.watchFeedback();
  await roundStarted();
  await context.pool.watchFeedback();
  await roundStarted();
  assert.equal(context.entry("NBF-1").verdictNotPosted, `${NOT_POSTED}: ${reason}${RETRY_AT_00_15}`);
  await context.pool.watchFeedback();
  await roundStarted();
  assert.equal(made.posts.length, 1, "a refusal the door would repeat is not asked again");
});

test("a reviewer that ended with no verdict file is prompted once, then a fresh one is started once, and only a fresh one that also ends with no file says so on the run", async () => {
  const made = unpostedReviewer({ file: null });
  const context = await reviewedRun(made.port, { 1: feedbackPull() });
  await watched(context);
  assert.deepEqual(made.prompts, [{ pr: approvedPr.url, head: "h1" }], "prompted once, as a reviewer that has just started is");
  assert.equal(context.entry("NBF-1").verdictNotPosted, undefined, "the first look says nothing yet");
  assert.equal(made.starts.length, 1, "the first reviewer is the only start so far");
  await watched(context);
  assert.equal(made.starts.length, 2, "the second look with no file starts one fresh reviewer for the head (A11-459)");
  assert.equal(context.entry("NBF-1").verdictNotPosted, undefined, "and says nothing while it works");
  assert.equal(made.prompts.length, 1, "without prompting again");
  await watched(context);
  assert.equal(context.entry("NBF-1").verdictNotPosted, `${NOT_POSTED}: the reviewer ended without writing a verdict file${RETRY_AT_00_15}`, "a fresh reviewer that also ended with no file is the failure the run says");
  assert.equal(made.starts.length, 2, "and no third reviewer is started for the head");
  assert.deepEqual(made.posts, [], "nothing is posted without a file");
});

test("a reviewer whose pane a restart took and whose prompt was refused is replaced by a fresh one, once per head, even after another restart", async () => {
  const made = unpostedReviewer({ file: null, settled: "gone" });
  const refusing: ReviewerPort = { ...made.port, async reprompt(ref) { made.prompts.push(ref); return { refusal: "Command failed: herdr agent prompt reviewer-agent-org-2081" }; } };
  const context = await reviewedRun(refusing, { 1: feedbackPull() });
  await watched(context);
  assert.equal(made.starts.length, 1);
  await context.restart().watchFeedback();
  await roundStarted();
  assert.equal(made.starts.length, 2, "the board restarted and the one prompt failed: a fresh reviewer is started");
  assert.equal(readReviewerMemory(reviewerMemoryPath(context.settings.stateDir)).memory.reposts.get(`${approvedPr.url}@h1`)?.fresh, true, "and it is remembered on disk");
  await context.restart().watchFeedback();
  await roundStarted();
  assert.equal(made.starts.length, 2, "a restarted pool does not start a second fresh reviewer for the head");
});

test("a fresh reviewer the start refuses is tried again on the next look, and the failure is not said before one has ended", async () => {
  const made = unpostedReviewer({ file: null });
  let isRefuse = true;
  const port: ReviewerPort = { ...made.port, async start(ref) { made.starts.push(ref); return isRefuse && made.starts.length === 2 ? { refusal: "no reviewer for it: herdr did not list the session" } : { label: "reviewer-7" }; } };
  const context = await reviewedRun(port, { 1: feedbackPull() });
  await watched(context);
  await watched(context);
  assert.equal(made.starts.length, 2, "the fresh start was refused");
  assert.equal(context.entry("NBF-1").verdictNotPosted, undefined, "and says nothing: no fresh reviewer has ended with no file");
  isRefuse = false;
  await watched(context);
  assert.equal(made.starts.length, 3, "the next look asks again");
});

/**
 * A run whose reviewer for h1 ended with no verdict file, was prompted, and whose fresh reviewer also ended with none: the give-up, at `clock.at`.
 * @param port the reviewer port the run's reviewers start through
 * @param starts the reviewers the port has been asked to start, in order
 * @param clock the clock the run reads, moved on by the test
 * @param clock.at the time of the clock, in milliseconds
 */
async function gaveUp(port: ReviewerPort, starts: readonly ReviewerRef[], clock: AtTime) {
  const context = await readyRun(ghFor({ 1: feedbackPull() }), { tickets: REVIEWING, reviewerPort: port, now: () => clock.at });
  for (let watch = 0; watch < 4; watch += 1) await watched(context);
  assert.equal(starts.length, 2, "the first reviewer and its one fresh reviewer (A11-459)");
  return context;
}

test("A11-485: a head whose fresh reviewer also ended with no verdict file gets another fresh reviewer fifteen minutes later, and the run says when until then", async () => {
  const made = unpostedReviewer({ file: null });
  const clock = { at: 100 };
  const context = await gaveUp(made.port, made.starts, clock);
  assert.equal(context.entry("NBF-1").verdictNotPosted, `${NOT_POSTED}: the reviewer ended without writing a verdict file${RETRY_AT_00_15}`, "the note says when the next retry is");
  assert.equal(context.entry("NBF-1").verdictRetryAt, 100 + VERDICT_RETRY_MS, "and the run records it, which the unrouted-waits sweep reads");
  clock.at = 100 + VERDICT_RETRY_MS - 1;
  await watched(context);
  assert.equal(made.starts.length, 2, "nothing is started before the retry is due");
  clock.at = 100 + VERDICT_RETRY_MS;
  await watched(context);
  assert.deepEqual(made.starts.map((ref) => ref.head), ["h1", "h1", "h1"], "at the retry a fresh reviewer is started for the same head");
  assert.equal(context.entry("NBF-1").verdictNotPosted, undefined, "and nothing is said while it works");
  assert.equal(context.entry("NBF-1").verdictRetryAt, undefined, "and no retry is recorded on the run");
  await watched(context);
  assert.equal(made.prompts.length, 2, "the retried reviewer that ends with no file gets its own prompt");
});

test("A11-485: a scheduled retry survives a board restart, and the restarted pool makes it when it is due", async () => {
  const made = unpostedReviewer({ file: null });
  const clock = { at: 100 };
  const context = await gaveUp(made.port, made.starts, clock);
  assert.equal(readReviewerMemory(reviewerMemoryPath(context.settings.stateDir)).memory.reposts.get(`${approvedPr.url}@h1`)?.retryAt, 100 + VERDICT_RETRY_MS, "the retry time is on disk");
  clock.at = 100 + 2 * VERDICT_RETRY_MS;
  await context.restart().watchFeedback();
  await roundStarted();
  assert.equal(made.starts.length, 3, "the restarted pool starts the fresh reviewer the retry was due for");
});

test("A11-485: a verdict the door refused for good is tried again with a fresh reviewer, whose verdict file is posted on its own attempts", async () => {
  const reason = "pr-review-verdict: GH_REPO is unset and the project declaration cannot be read, so the repository is unknown";
  const made = unpostedReviewer({ reposts: [{ refusal: reason, final: true }, { posted: true }] });
  const clock = { at: 100 };
  const context = await readyRun(ghFor({ 1: feedbackPull() }), { tickets: REVIEWING, reviewerPort: made.port, now: () => clock.at });
  await watched(context);
  await watched(context);
  assert.equal(context.entry("NBF-1").verdictNotPosted, `${NOT_POSTED}: ${reason}${RETRY_AT_00_15}`);
  clock.at = 100 + VERDICT_RETRY_MS;
  await watched(context);
  assert.equal(made.starts.length, 2, "a fresh reviewer is started for the head");
  await watched(context);
  assert.equal(made.posts.length, 2, "its verdict file is posted again, on attempts of its own");
  assert.equal(context.entry("NBF-1").verdictNotPosted, undefined);
});

/** herdr's own refusal to start an agent, the kind two of which in a row for one reason read Needs you (A11-241). */
const HERDR_REFUSED = 'herdr refused to start "reviewer-7": agent_pane_busy';

test("A11-485: a retry whose fresh reviewer herdr refuses is scheduled again, fifteen minutes on, and refused retries never hand the head to a person", async () => {
  const made = unpostedReviewer({ file: null });
  const port: ReviewerPort = { ...made.port, async start(ref) { made.starts.push(ref); return made.starts.length >= 3 && made.starts.length <= 4 ? { refusal: HERDR_REFUSED } : { label: "reviewer-7" }; } };
  const clock = { at: 100 };
  const context = await gaveUp(port, made.starts, clock);
  clock.at = 100 + VERDICT_RETRY_MS;
  await watched(context);
  assert.equal(made.starts.length, 3, "the retry asked for a fresh reviewer, and herdr refused it");
  assert.equal(context.entry("NBF-1").verdictRetryAt, 100 + 2 * VERDICT_RETRY_MS, "the next retry is scheduled");
  assert.match(context.entry("NBF-1").verdictNotPosted ?? "", /a fresh reviewer could not be started: herdr refused to start "reviewer-7": agent_pane_busy; the pool starts a fresh reviewer for it at 00:30 UTC$/);
  clock.at = 100 + 2 * VERDICT_RETRY_MS;
  await watched(context);
  assert.equal(made.starts.length, 4, "and made when it is due");
  assert.equal(context.entry("NBF-1").reviewerRefused, undefined, "two refusals of retries for one reason are not herdr's refusal note, which reads Needs you");
  assert.equal(context.entry("NBF-1").verdictRetryAt, 100 + 3 * VERDICT_RETRY_MS, "the pool keeps retrying");
});

test("A11-485: at its retry time a head whose pull request cannot be read, or whose reviewer is still working, keeps its line and its retry", async () => {
  const made = unpostedReviewer({ file: null });
  const seen = { working: false, unread: false };
  const port: ReviewerPort = { ...made.port, settled: async () => (seen.working ? "working" : "ended") };
  const gh = ghFor({ 1: feedbackPull() });
  const readPullState = gh.codeHost.readPullState.bind(gh.codeHost);
  gh.codeHost.readPullState = async (url) => (seen.unread ? null : readPullState(url));
  const clock = { at: 100 };
  const context = await readyRun(gh, { tickets: REVIEWING, reviewerPort: port, now: () => clock.at });
  for (let watch = 0; watch < 4; watch += 1) await watched(context);
  assert.equal(made.starts.length, 2, "given up after the first reviewer and its fresh one");
  const said = `${NOT_POSTED}: the reviewer ended without writing a verdict file${RETRY_AT_00_15}`;
  const heldWhile = async (why: keyof typeof seen, message: string) => {
    seen[why] = true;
    await watched(context);
    seen[why] = false;
    assert.deepEqual([made.starts.length, context.entry("NBF-1").verdictNotPosted, context.entry("NBF-1").verdictRetryAt], [2, said, 100 + VERDICT_RETRY_MS], message);
  };
  clock.at = 100 + VERDICT_RETRY_MS;
  await heldWhile("unread", "a pull request that cannot be read is no reason to forget the wait");
  await heldWhile("working", "nor is a reviewer still working on the head: an overdue retry stays visible to the signal");
  await watched(context);
  assert.equal(made.starts.length, 3, "once it has ended, the retry is made");
});

/**
 * Each shape is a give-up that a board from before retries existed left on disk, with no retry time: a head whose fresh reviewer also ended with no verdict file,
 * and a verdict the door refused for good with its attempts used up.
 */
const BEFORE_A11_485: readonly (readonly [string, Repost])[] = [
  ["the reviewer ended without writing a verdict file", { attempts: 1, reason: "the reviewer ended without writing a verdict file", fresh: true }],
  ["the door refused for good", { attempts: MAX_REPOST_ATTEMPTS, reason: "pr-review-verdict: GH_REPO is unset and the project declaration cannot be read, so the repository is unknown" }],
];

/**
 * The run and reviewers.json as a board from before A11-485 left a give-up on NBF-1's h1: `old` in the memory, and a line with no retry time on the run.
 * @param context the run's setup, whose store and state folder are written
 * @param old the give-up as the older board recorded it
 */
function recordedBeforeA11_485(context: Awaited<ReturnType<typeof readyRun>>, old: Repost): void {
  const path = reviewerMemoryPath(context.settings.stateDir);
  const { memory } = readReviewerMemory(path);
  memory.reposts.set(`${approvedPr.url}@h1`, old);
  writeReviewerMemory(path, memory);
  context.store.set(recordVerdictNotPosted(context.store.get(), "NBF-1", { reason: `${NOT_POSTED}: ${old.reason}` }));
}

for (const [shape, old] of BEFORE_A11_485) {
  test(`A11-488: a give-up recorded before A11-485 (${shape}) gets a retry time on the new version's first sweep, leaves the signal, and a fresh reviewer fifteen minutes later`, async () => {
    const made = unpostedReviewer({ file: null });
    const clock = { at: 100 };
    const context = await gaveUp(made.port, made.starts, clock);
    recordedBeforeA11_485(context, old);
    const signalled = () => firingWaits(unroutedWaits(context.store.get(), []), { "verdict-not-posted:NBF-1": 100 }, clock.at).map(({ id }) => id);
    const upgradedAt = 100 + 2 * 60 * 60_000;
    clock.at = upgradedAt;
    assert.deepEqual(signalled(), ["verdict-not-posted:NBF-1"], "the old record has waited two hours with nothing scheduled: the signal lists it");
    const upgraded = { pool: context.restart() };
    await watched(upgraded);
    assert.equal(readReviewerMemory(reviewerMemoryPath(context.settings.stateDir)).memory.reposts.get(`${approvedPr.url}@h1`)?.retryAt, upgradedAt + VERDICT_RETRY_MS, "the first sweep schedules a retry, on disk");
    assert.equal(context.entry("NBF-1").verdictNotPosted, `${NOT_POSTED}: ${old.reason}; the pool starts a fresh reviewer for it at 02:15 UTC`, "the run's line names the time of the fresh reviewer");
    assert.equal(context.entry("NBF-1").verdictRetryAt, upgradedAt + VERDICT_RETRY_MS, "and the run records it");
    assert.deepEqual(signalled(), [], "so the signal no longer lists it");
    assert.equal(made.starts.length, 2, "nothing is started before the retry is due");
    clock.at = upgradedAt + VERDICT_RETRY_MS;
    await watched(upgraded);
    assert.deepEqual(made.starts.map((ref) => ref.head), ["h1", "h1", "h1"], "a later sweep starts a fresh reviewer for the head");
    assert.equal(context.entry("NBF-1").verdictNotPosted, undefined, "and nothing is said while it works");
  });
}
