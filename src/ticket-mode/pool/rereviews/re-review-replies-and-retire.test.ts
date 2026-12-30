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
import assert from "node:assert/strict";
import { test } from "node:test";

import { type Outcome } from "../../queue/queue-entries-and-outcomes.ts";
import { loadReviewerGate, readReviewerMemory, REVIEWER_LOGIN, reviewerMemoryPath, type ReviewerPort, writeReviewerMemory } from "../../reviewer-port/reviewer-port.ts";
import { eachCaseAsync } from "../fixtures/each-case.test.support.ts";
import { readyRun, reviewedRun, startedFor } from "../fixtures/pull-and-reviewer-fixture.test.support.ts";
import { feedbackPull, ghFor } from "../fixtures/pull-and-reviewer-fixture/described-pulls.test.support.ts";
import { finishRound, roundStarted, watchRound } from "../fixtures/pull-and-reviewer-fixture/feedback-rounds.test.support.ts";
import { REVIEWING } from "../fixtures/pull-and-reviewer-fixture/reviewer-port-fakes.test.support.ts";
import { captureStderr, setup } from "../fixtures/run-setup-fixture.test.support.ts";
import { approvedPr, sweptPr } from "../fixtures/run-setup-fixture/pull-urls.test.support.ts";
import { BLOCK, replyAt, reviewAt, TWO_PART_TICKET } from "../fixtures/tracker-and-writer-fixture/review-records.test.support.ts";
import { rereviewer, reviewerWith, sweptClock } from "../fixtures/tracker-and-writer-fixture/reviewer-ports.test.support.ts";
import { doorRefusedCopy } from "../standoff/pool-standoff-fixture.ts";
import type { ReplyReadingHost } from "./re-review-replies-and-retire.types.ts";

/**
 * A swept pool whose queue holds NBF-1 with `description` and `sweptPr` as its pull request: the finished run the reviewer's Done-when is read from.
 * @param port the reviewer port the sweep starts its reviewers through
 * @param pulls the pull requests described by number
 * @param description the ticket's description, which holds the Done-when
 */
async function sweptWithTicket(port: ReviewerPort, pulls: Record<number, unknown>, description = TWO_PART_TICKET) {
  await loadReviewerGate();
  sweptClock.ms = 25 * 60_000;
  const context = setup({ max: 1, keys: ["NBF-1"], tickets: REVIEWING, gh: ghFor(pulls), reviewerPort: port, now: () => sweptClock.ms });
  const queue = context.store.get();
  context.store.set({ ...queue, entries: [{ ...queue.entries[0], phase: "finished", ticket: { ...queue.entries[0].ticket, description }, outcome: { kind: "ready-pr", prs: [{ repo: "nbl-ui-netbox", url: sweptPr }] } as Outcome }] });
  return context;
}

test("A11-156: a reply to the reviewer's block with no new commit starts one re-review of that head, with the reply and the ticket's Done-when in its brief; the board says so, and the approval closes it", async () => {
  const { port, starts, closes, end } = rereviewer();
  const pulls: Record<number, unknown> = { 1: feedbackPull({ reviews: [BLOCK()] }) };
  const context = await sweptWithTicket(port, pulls);
  const path = reviewerMemoryPath(context.settings.stateDir);
  await context.pool.reviewNewHeads();
  assert.equal(starts.length, 0, "a block with no reply asks for nothing");
  assert.equal(context.pool.pullReviews()[sweptPr], "changes requested at h1");
  pulls[1] = feedbackPull({ reviews: [BLOCK()], comments: [replyAt("worker-bot", 20)] });
  await context.pool.reviewNewHeads();
  assert.equal(starts.length, 1, "the reply starts a re-review");
  assert.deepEqual(starts[0].ref, { pr: sweptPr, head: "h1" }, "of the same head, which has no new commit");
  assert.deepEqual(starts[0].brief?.rereview?.replies, [{ author: "worker-bot", url: `${sweptPr}#issuecomment-20`, text: "This is not a defect in this diff: the live migration is run after the release." }]);
  const doneWhen = starts[0].brief?.doneWhen ?? "";
  assert.ok(doneWhen.startsWith("## Done-when") && doneWhen.includes("### Before merge") && doneWhen.includes("### After merge (who runs it)") && doneWhen.includes("after 0.9.0 is installed"), "the ticket's Done-when, both parts");
  assert.ok(doneWhen.includes("## Acceptance") && !doneWhen.includes("## Notes"), "then its Acceptance (HEY-302), and no other section");
  assert.equal(context.pool.pullReviews()[sweptPr], "re-review asked by reply at h1");
  assert.ok(readReviewerMemory(path).memory.rereviewed.has(`${sweptPr}@h1`), "recorded on disk");
  await context.pool.reviewNewHeads();
  assert.deepEqual([starts.length, closes.length], [1, 0], "the block at its head does not close the re-reviewer, and a second sweep starts nothing");
  assert.equal(context.pool.pullReviews()[sweptPr], "re-review asked by reply at h1");
  pulls[1] = feedbackPull({ reviews: [BLOCK(), reviewAt(REVIEWER_LOGIN, "APPROVED", { commit: "h1", minute: 30 })], comments: [replyAt("worker-bot", 20)] });
  end();
  await context.pool.reviewNewHeads();
  assert.deepEqual(closes, [{ pr: sweptPr, head: "h1" }], "the approval closes it");
  assert.equal(context.pool.pullReviews()[sweptPr], "approved at h1");
  pulls[1] = feedbackPull({ reviews: [BLOCK(), reviewAt(REVIEWER_LOGIN, "APPROVED", { commit: "h1", minute: 30 })], comments: [replyAt("worker-bot", 20), replyAt("worker-bot", 40, "one more")] });
  await context.restart().reviewNewHeads();
  assert.equal(starts.length, 1, "a second reply, after a restart, starts nothing more");
});

test("A11-156, A11-235: a head is re-reviewed by reply once, and again only by a reply posted after its last look; the look is kept across a restart", async () => {
  const { port, starts, end, control } = rereviewer();
  const pulls: Record<number, unknown> = { 1: feedbackPull({ reviews: [BLOCK()], comments: [replyAt("worker-bot", 20)] }) };
  const context = await sweptWithTicket(port, pulls);
  await context.pool.reviewNewHeads();
  assert.equal(starts.length, 1);
  control.file = doorRefusedCopy();
  end();
  await context.pool.reviewNewHeads();
  assert.equal(control.open, false, "closed once its turn ended");
  assert.equal(context.pool.pullReviews()[sweptPr], "changes requested at h1", "and the board reads the standing block");
  await context.pool.reviewNewHeads();
  await context.restart().reviewNewHeads();
  assert.equal(starts.length, 1, "the reply it was started for is not new again, before or after a restart: the head is not re-reviewed by the same reply twice");
  sweptClock.ms = 55 * 60_000;
  pulls[1] = feedbackPull({ reviews: [BLOCK()], comments: [replyAt("worker-bot", 20), replyAt("worker-bot", 50, "I disagree, again")] });
  await context.restart().reviewNewHeads();
  assert.equal(starts.length, 2, "a reply posted after the last look is something new, and is read after a restart");
  assert.deepEqual(starts[1].brief?.rereview?.replies.map(({ text }) => text), ["I disagree, again"], "and only it is quoted");
  assert.equal(context.store.get().entries[0].rounds, 2, "each re-review is one of the run's rounds");
});

test("A11-156: an unconvinced re-review is not read as a lost verdict: no repost, no `verdict not posted` line, no prompt, and the board reads changes requested", async () => {
  const { port, starts, reposts, prompts, end, control } = rereviewer();
  const pulls: Record<number, unknown> = { 1: feedbackPull({ reviews: [BLOCK()], comments: [replyAt("worker-bot", 20)] }) };
  const context = await sweptWithTicket(port, pulls);
  writeReviewerMemory(reviewerMemoryPath(context.settings.stateDir), { heads: new Map(), started: new Set([`${sweptPr}@h1`]), resumed: new Set(), reposts: new Map(), rereviewed: new Set(), seen: new Map(), unclaimed: new Map(), looks: new Map(), refusals: new Map(), carried: new Map(), starts: [] });
  const logged = await captureStderr(async () => {
    await context.pool.reviewNewHeads();
    end();
    control.file = doorRefusedCopy();
    await context.pool.reviewNewHeads();
    await context.pool.reviewNewHeads();
  });
  assert.equal(starts.length, 1);
  assert.deepEqual([reposts, prompts], [[], []], "the verdict file the door refused is not posted again, and the reviewer is not prompted");
  assert.deepEqual(logged.filter((line) => line.includes("verdict not posted") || line.includes("is not posted")), []);
  assert.equal(context.store.get().entries[0].verdictNotPosted, undefined);
  assert.equal(context.pool.pullReviews()[sweptPr], "changes requested at h1");
});

test("A11-156: a reply that is not from the board's account or a declared person, was posted before the block, or comes with an approval already at the head starts nothing; a declared person's does", async () => {
  const scenarios: [string, ReturnType<typeof feedbackPull>, boolean][] = [
    ["an undeclared login", feedbackPull({ reviews: [BLOCK()], comments: [replyAt("a-stranger", 20)] }), false],
    ["the reviewer's own comment", feedbackPull({ reviews: [BLOCK()], comments: [replyAt(REVIEWER_LOGIN, 20)] }), false],
    ["a reply posted before the block", feedbackPull({ reviews: [BLOCK(30)], comments: [replyAt("worker-bot", 20)] }), false],
    ["a reply with no text", feedbackPull({ reviews: [BLOCK()], comments: [replyAt("worker-bot", 20, "")] }), false],
    ["an approval already at the head", feedbackPull({ reviews: [BLOCK(), reviewAt(REVIEWER_LOGIN, "APPROVED", { commit: "h1", minute: 15 })], comments: [replyAt("worker-bot", 20)] }), false],
    ["a person the org declares", feedbackPull({ reviews: [BLOCK()], comments: [replyAt("DanBeckDev", 20, "The block is wrong: see the ticket's After-merge part.")] }), true],
    ["the board's own account", feedbackPull({ reviews: [BLOCK()], comments: [replyAt("worker-bot", 20)] }), true],
  ];
  await eachCaseAsync((scenarios), async ([why, pull, starts]) => {
    const { port, starts: made } = rereviewer();
    const context = await sweptWithTicket(port, { 1: pull });
    await context.pool.reviewNewHeads();
    assert.equal(made.length, starts ? 1 : 0, why);
  });
});

test("A11-156: a head that moved is a first review with no replies in its brief, not a re-review; the memory of the old head does not carry over", async () => {
  const { port, starts, end } = rereviewer();
  const pulls: Record<number, unknown> = { 1: feedbackPull({ reviews: [BLOCK()], comments: [replyAt("worker-bot", 20)] }) };
  const context = await sweptWithTicket(port, pulls);
  await context.pool.reviewNewHeads();
  assert.equal(starts[0].brief?.rereview !== undefined, true, "h1 is re-reviewed by reply");
  end();
  pulls[1] = feedbackPull({ head: "h2", reviews: [BLOCK()], comments: [replyAt("worker-bot", 20)] });
  await port.close({ pr: sweptPr, head: "h1" });
  await context.pool.reviewNewHeads();
  assert.deepEqual(starts.map(({ ref }) => ref.head), ["h1", "h2"]);
  assert.equal(starts[1].brief?.rereview, undefined, "the new head is a first review");
  assert.equal(starts[1].brief?.doneWhen?.startsWith("## Done-when"), true, "and still carries the ticket's Done-when");
});

test("A11-156: a first review of a pull request no run holds says its body is the only copy of the contract: the brief carries no Done-when", async () => {
  const { port, starts } = rereviewer();
  await loadReviewerGate();
  const context = setup({ max: 1, keys: [], tickets: REVIEWING, gh: ghFor({ 1: feedbackPull() }), reviewerPort: port });
  await context.pool.reviewNewHeads();
  assert.deepEqual(starts.map(({ brief }) => brief), [{ doneWhen: null }]);
  const other = rereviewer();
  const noSection = await sweptWithTicket(other.port, { 1: feedbackPull() }, "A ticket with no Done-when section.");
  await noSection.pool.reviewNewHeads();
  assert.deepEqual(other.starts.map(({ brief }) => brief), [{ doneWhen: null, authorModels: ["sonnet"] }], "a ticket with no such section has none to quote");
});

test("A11-156: a refused re-review start is not remembered, so the next sweep asks again; an unreadable reply read starts nothing and is asked again", async () => {
  const { port, starts, control } = rereviewer();
  const pulls: Record<number, unknown> = { 1: feedbackPull({ reviews: [BLOCK()], comments: [replyAt("worker-bot", 20)] }) };
  const context = await sweptWithTicket(port, pulls);
  const path = reviewerMemoryPath(context.settings.stateDir);
  control.refuse = "another instance holds the review";
  const logged = await captureStderr(async () => {
    await context.pool.reviewNewHeads();
    await context.pool.reviewNewHeads();
  });
  assert.equal(starts.length, 2, "asked again on the next sweep");
  assert.equal(logged.filter((line) => line.includes("another instance holds the review")).length, 1, "and said once");
  assert.equal(readReviewerMemory(path).memory.rereviewed.size, 0, "a refused start leaves no record");
  control.refuse = null;
  await context.pool.reviewNewHeads();
  assert.equal(starts.length, 3, "and starts once the refusal is gone");
  assert.equal(readReviewerMemory(path).memory.rereviewed.has(`${sweptPr}@h1`), true);
});

test("A11-156: replies that cannot be read start nothing and are said once; the next sweep reads them", async () => {
  const { port, starts } = rereviewer();
  const pulls: Record<number, unknown> = { 1: feedbackPull({ reviews: [BLOCK()], comments: [replyAt("worker-bot", 20)] }) };
  await loadReviewerGate();
  const gh = ghFor(pulls);
  const readable = gh.codeHost.readReplies;
  let isReadableNow = false;
  gh.codeHost.readReplies = async (url, request) => (isReadableNow ? readable(url, request) : null);
  const context = setup({ max: 1, keys: [], tickets: REVIEWING, gh, reviewerPort: port });
  const logged = await captureStderr(async () => {
    await context.pool.reviewNewHeads();
    await context.pool.reviewNewHeads();
  });
  assert.equal(starts.length, 0, "null is not 'no reply' and not 'a reply'");
  assert.equal(logged.filter((line) => line.includes("its replies could not be read")).length, 1, "said once across two sweeps");
  isReadableNow = true;
  await context.pool.reviewNewHeads();
  assert.equal(starts.length, 1, "and read on the next sweep");
});

test("A11-156: a long thread quotes the newest ten replies; a code host that reads no replies asks for no re-review and is said once", async () => {
  const { port, starts } = rereviewer();
  const thread = Array.from({ length: 14 }, (_, i) => replyAt("worker-bot", 20 + i, `reply ${i}`));
  const context = await sweptWithTicket(port, { 1: feedbackPull({ reviews: [BLOCK()], comments: thread }) });
  await context.pool.reviewNewHeads();
  assert.deepEqual(starts[0].brief?.rereview?.replies.map(({ text }) => text), thread.slice(-10).map(({ body }) => body), "the newest ten, oldest first");
  const old = rereviewer();
  await loadReviewerGate();
  const gh = ghFor({ 1: feedbackPull({ reviews: [BLOCK()], comments: [replyAt("worker-bot", 20)] }) });
  (gh.codeHost as ReplyReadingHost).readReplies = undefined;
  const legacy = setup({ max: 1, keys: [], tickets: REVIEWING, gh, reviewerPort: old.port });
  const logged = await captureStderr(async () => {
    await legacy.pool.reviewNewHeads();
    await legacy.pool.reviewNewHeads();
  });
  assert.equal(old.starts.length, 0);
  assert.equal(logged.filter((line) => line.includes("the code host does not read replies")).length, 1);
});

test("A11-156, A11-235: a reply to a watched run's block starts the re-review from the watch too, once its round has ended and as one of the run's rounds, and a re-review that stays unconvinced asks the worker for no new round", async () => {
  const { port, starts, end } = rereviewer();
  const pulls: Record<number, unknown> = { 1: feedbackPull({ reviews: [BLOCK()] }) };
  let clock = 25 * 60_000;
  const context = await readyRun(ghFor(pulls), { tickets: REVIEWING, reviewerPort: port, now: () => clock });
  writeReviewerMemory(reviewerMemoryPath(context.settings.stateDir), { heads: new Map(), started: new Set([`${approvedPr.url}@h1`]), resumed: new Set(), reposts: new Map(), rereviewed: new Set(), seen: new Map(), unclaimed: new Map(), looks: new Map(), refusals: new Map(), carried: new Map(), starts: [] });
  await watchRound(context.pool);
  assert.deepEqual([context.entry("NBF-1").phase, context.entry("NBF-1").rounds], ["running", 1], "the block asks the worker for one round");
  clock += 2 * 60_000;
  pulls[1] = feedbackPull({ reviews: [BLOCK()], comments: [replyAt("worker-bot", 26)] });
  await finishRound(context);
  await watchRound(context.pool);
  assert.equal(starts.length, 1, "the worker's reply starts the re-review from the watch");
  end();
  await watchRound(context.pool);
  await watchRound(context.pool);
  assert.deepEqual([context.entry("NBF-1").phase, context.entry("NBF-1").rounds], ["finished", 2], "a re-review that stays unconvinced asks the worker for no new round, and is the one round it counts as");
});

test("A11-156: the pool forgets a merged pull request's re-review record, and a record the file holds is not brought back", async () => {
  const { port, starts } = rereviewer();
  const pulls: Record<number, unknown> = { 1: feedbackPull({ reviews: [BLOCK()], comments: [replyAt("worker-bot", 20)] }) };
  const context = await sweptWithTicket(port, pulls);
  await context.pool.reviewNewHeads();
  const path = reviewerMemoryPath(context.settings.stateDir);
  assert.equal(readReviewerMemory(path).memory.rereviewed.size, 1);
  pulls[1] = feedbackPull({ state: "MERGED", reviews: [BLOCK()], comments: [replyAt("worker-bot", 20)] });
  await context.pool.releaseReviewers();
  assert.equal(readReviewerMemory(path).memory.rereviewed.size, 0, "dropped from disk with the pull request");
  assert.equal(starts.length, 1);
});

test("a merged pull request's reviewer is retired by the sweep, and what the pool remembers of it is dropped from disk", async () => {
  const { port, starts, retired } = reviewerWith();
  const pulls = { 1: feedbackPull() };
  const context = await startedFor(port, pulls);
  assert.deepEqual(starts.map((ref) => ref.head), ["h1"]);
  const memory = () => readReviewerMemory(reviewerMemoryPath(context.settings.stateDir)).memory;
  assert.equal(memory().started.size, 1, "remembered before the merge");
  pulls[1] = feedbackPull({ state: "MERGED" });
  await context.pool.releaseReviewers();
  assert.deepEqual(retired, [approvedPr.url], "retired once");
  assert.deepEqual([...memory().started, ...memory().resumed], [], "forgotten on disk too");
  assert.deepEqual(starts.map((ref) => ref.head), ["h1"], "nothing is started by the sweep");
});

test("a closed pull request is retired the same way as a merged one", async () => {
  const { port, retired } = reviewerWith();
  const pulls = { 1: feedbackPull() };
  const context = await reviewedRun(port, pulls);
  pulls[1] = feedbackPull({ state: "CLOSED" });
  await context.pool.releaseReviewers();
  assert.deepEqual(retired, [approvedPr.url]);
});

test("an open pull request's reviewer is left alone by the sweep, and still remembered", async () => {
  const { port, retired } = reviewerWith();
  const context = await reviewedRun(port, { 1: feedbackPull() });
  await context.pool.releaseReviewers();
  assert.deepEqual(retired, []);
  assert.equal(readReviewerMemory(reviewerMemoryPath(context.settings.stateDir)).memory.started.size, 1);
});

test("a pull request whose state cannot be read is kept and logged, and asked again on the next sweep", async () => {
  const { port, retired } = reviewerWith();
  const pulls: Record<number, unknown> = { 1: feedbackPull() };
  const context = await reviewedRun(port, pulls);
  delete pulls[1];
  const logged = await captureStderr(async () => { await context.pool.releaseReviewers(); });
  assert.deepEqual(retired, []);
  assert.ok(logged.some((line) => line.includes(`${approvedPr.url}: its state could not be read`)), "the unread state is logged");
  assert.equal(readReviewerMemory(reviewerMemoryPath(context.settings.stateDir)).memory.started.size, 1, "and remembered");
});

test("a retire that is refused keeps what the pool remembers, and the next sweep retries it", async () => {
  let isRefuse = true;
  const { port, retired } = reviewerWith({ retire: () => (isRefuse ? { refusal: "no retire for it: reviewer-7 is still working" } : { retired: true, report: null }) });
  const pulls = { 1: feedbackPull() };
  const context = await reviewedRun(port, pulls);
  pulls[1] = feedbackPull({ state: "MERGED" });
  const logged = await captureStderr(async () => { await context.pool.releaseReviewers(); });
  assert.ok(logged.some((line) => line.includes("still working")), "the refusal is logged");
  assert.equal(readReviewerMemory(reviewerMemoryPath(context.settings.stateDir)).memory.started.size, 1, "kept on disk");
  isRefuse = false;
  await context.pool.releaseReviewers();
  assert.equal(retired.length, 2, "retried on the next sweep");
  assert.equal(readReviewerMemory(reviewerMemoryPath(context.settings.stateDir)).memory.started.size, 0, "and forgotten once it has gone");
});

test("a restarted pool retires a merged pull request from the memory read off disk", async () => {
  const pulls = { 1: feedbackPull() };
  const { port, retired } = reviewerWith();
  const context = await reviewedRun(port, pulls);
  pulls[1] = feedbackPull({ state: "MERGED" });
  await context.restart().releaseReviewers();
  assert.deepEqual(retired, [approvedPr.url], "the restarted pool retires it");
});

test("a reviewer the session lists with no memory of it is retired once its pull request has merged", async () => {
  const { port, retired, starts } = reviewerWith({ listedPulls: () => [approvedPr.url] });
  const pulls: Record<number, unknown> = { 1: feedbackPull() };
  const context = await readyRun(ghFor(pulls), { tickets: REVIEWING, reviewerPort: port });
  pulls[1] = feedbackPull({ state: "MERGED" });
  await context.pool.releaseReviewers();
  assert.deepEqual(retired, [approvedPr.url], "a reviewer a ticket:review start left is retired");
  assert.deepEqual(starts, [], "and nothing is started");
});

test("a reviewer is not started for a pull request that has merged, even one the pool has forgotten and the tracker still shows open", async () => {
  const { port, starts } = reviewerWith();
  const pulls: Record<number, unknown> = { 1: feedbackPull() };
  const context = await readyRun(ghFor(pulls), { tickets: REVIEWING, reviewerPort: port });
  pulls[1] = feedbackPull({ state: "MERGED" });
  await context.pool.watchFeedback();
  await roundStarted();
  assert.deepEqual(starts, [], "no reviewer is started for a merged pull request");
});
