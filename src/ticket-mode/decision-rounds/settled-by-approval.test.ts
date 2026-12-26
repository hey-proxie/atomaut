// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the code host, the reviewer, the tracker, herdr and the clock are all injected fakes; nothing is spawned
/** module: HEY-325 -- a Decisions round that a review has already settled ends with no worker: on HEY-309 the reviewer approved the unchanged head after the decision, and the pull request stayed held while the round waited for a slot */
import { withBoardRecord } from "../decisions/board-records.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { boardLogOf } from "../board-log/board-log-capture.ts";
import { listEntry } from "../queue-view/queue-view.ts";
import { cardNoteLines } from "../board-view/card-note.ts";
import { newPoolContext } from "../pool/pool-context.ts";
import { decisionLanded } from "../pool-ticket-text/pool-decisions-change.ts";
import { restartLostRereview } from "../pool-reviewers/pool-review-by-hand.ts";
import { APP_LOGIN, clock, HEAD, MINUTE, REPO, settled, standoffRun, trackerWith } from "../pool/standoff/pool-standoff-fixture.ts";
import { wokenPassFinished } from "../pool-settle/pool-settled-fixture.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { logEvent, logOf } from "../queue/run-log.ts";
import { ticketReadOf } from "../ticket-source/ticket-read.ts";
import type { AskedRun, Run } from "./settled-by-approval.types.ts";

const KEY = "NBF-1";
const DESCRIPTION = "## Why\n\nScore it.";
const DECIDED = `${DESCRIPTION}\n\n## Decisions\n\n- The departure is accepted.`;
const LINE = `Decisions round ended without a worker: the reviewer read the decision and approved ${HEAD}`;

const verdictBody = (word: string): string => `**Review of #1 at \`${HEAD}\`, by reviewer-1: ${word} (CI run 41)**\n\nReasons.\n`;
const NEEDS_DECISION = { state: "COMMENTED", body: verdictBody("needs a decision") };


/** A run whose decision the restarted review has read and approved, its round still queued, continuing a run that ended as `ended` says. */
async function approvedRun(ended?: string): Promise<Awaited<ReturnType<typeof askedRun>>> {
  const run = await askedRun(ended);
  await addDecision(run);
  await restartReview(run);
  await approves(run);
  return run;
}

/** Writes `description` to the ticket of `run` as `add_decision` does: the tracker takes it and the round that answers it is queued. */
async function addDecision(run: Awaited<ReturnType<typeof askedRun>>, description = DECIDED): Promise<void> {
  const { tracker } = run;
  await tracker.updateTicketText?.(KEY, { description });
  const texts = await tracker.texts?.([KEY]);
  const updatedAt = texts?.get(KEY)?.updatedAt;
  run.fixture.store.set(decisionLanded(run.fixture.store.get(), { key: KEY, description, updatedAt }, clock.ms));
  clock.ms += MINUTE;
}

/** A finished run, ended `reviewed` unless `ended` says otherwise, whose pull request the reviewer asks a decision on, on a board with no free slot, so a queued round waits. */
async function askedRun(ended = "reviewed"): Promise<AskedRun> {
  const tracker = trackerWith(DESCRIPTION);
  const run = await standoffRun({ first: NEEDS_DECISION, login: APP_LOGIN, descriptions: { [KEY]: DESCRIPTION }, tracker });
  const queue = logEvent(run.fixture.store.get(), KEY, { at: clock.ms, body: { kind: "finished", outcome: ended } });
  run.fixture.store.set({ ...queue, max: 0, entries: [{ ...queue.entries[0], briefedAgainst: ticketReadOf({ description: DESCRIPTION }, clock.ms) }] });
  return { ...run, tracker };
}

/** The `review` tool with `restart` on `run`, which is how the deciding session asks for the review again. */
async function restartReview(run: Run): Promise<void> {
  await run.pool.review(run.url, { restart: true });
  clock.ms += MINUTE;
}

/** The reviewer of `run` approves the head. */
const approves = (run: Run): Promise<void> => rules(run, "APPROVED", "convinced");

/** The reviewer of `run` posts `state` at the head, its verdict line saying `word`, and the pool looks at the pull request again. */
async function rules(run: Run, state: string, word: string): Promise<void> {
  clock.ms += MINUTE;
  Object.assign(run.pull, { reviews: [...run.pull.reviews, { author: APP_LOGIN, state, commit: HEAD, at: clock.ms, body: verdictBody(word) }] });
  clock.ms += MINUTE;
  await run.pool.reviewNewHeads();
}

/** One watch of the board of `run`, and the pass that keeps the holds. */
async function watch(run: Run): Promise<void> {
  await run.pool.watchFeedback();
  await settled();
  await run.pool.tick();
  await wokenPassFinished();
}

/** Asserts that the round of `run` is still queued and its pull request still held. */
const assertRoundStays = (run: Run): void => {
  assert.equal(run.entry().phase, "queued");
  assert.equal(run.entry().decisions, true);
  assert.equal(logOf(run.fixture.store.get(), KEY).some((event) => event.kind === "round-dropped"), false);
  assert.equal(run.host.queues.held.has(run.url), true, "the hold stays");
};

/** The lines of the card of `run`. */
const cardOf = (run: Run): string[] => cardNoteLines(listEntry(run.entry()), { queue: { entries: [run.entry()] }, publisher: undefined, now: clock.ms }, null);

test("HEY-325: an approval after the decision ends the queued round with no worker, says why on the card, and lifts the hold", async () => {
  const run = await askedRun();
  await addDecision(run);
  await watch(run);
  assertRoundStays(run);
  await restartReview(run);
  await approves(run);

  const lines = await boardLogOf(() => watch(run));
  assert.match(lines.join("\n"), /NBF-1: the reviewer read the newest decision and approved .* at h1, so its Decisions round ended without a worker/);

  assert.equal(run.entry().phase, "finished");
  assert.deepEqual(run.entry().outcome, { kind: "reviewed", prs: [{ repo: "nbl-ui-netbox", url: run.url }] });
  const events = logOf(run.fixture.store.get(), KEY);
  assert.equal(events.some((event) => event.kind === "started"), false, "no worker ran");
  const drop = events.find((event) => event.kind === "round-dropped");
  assert.deepEqual(drop?.kind === "round-dropped" && [drop.cause, drop.approved], ["decisions", [{ url: run.url, head: HEAD }]]);
  assert.ok(cardOf(run).includes(LINE), cardOf(run).join(" · "));
  assert.equal(run.host.queues.held.has(run.url), false, "the hold is lifted");

  await run.pool.refreshTracker();
  await watch(run);
  assert.equal(run.entry().phase, "finished", "the same decision queues no second round");
  await addDecision(run, `${DECIDED}\n- And rename it.`);
  assert.equal(run.entry().phase, "queued", "a later decision still does");
  assert.equal(run.entry().decisionsSettled, undefined);
});

test("HEY-325: an approval from before the decision leaves the round", async () => {
  const run = await askedRun();
  await approves(run);
  await addDecision(run);
  await watch(run);
  assertRoundStays(run);
});

test("HEY-325: a reviewer started before the decision that approves after it leaves the round", async () => {
  const run = await askedRun();
  await restartReview(run);
  await addDecision(run);
  await approves(run);
  await watch(run);
  assertRoundStays(run);
});

for (const [verdict, state, word] of [["requests changes", "CHANGES_REQUESTED", "not convinced"], ["needs a decision again", "COMMENTED", "needs a decision"]] as const) {
  test(`HEY-325: a decision the reviewer finds unmet, as it ${verdict}, leaves the round`, async () => {
    const run = await askedRun();
    await addDecision(run);
    await restartReview(run);
    await rules(run, state, word);
    await watch(run);
    assertRoundStays(run);
  });
}

test("HEY-325: a second decision added after the approving review started leaves the round", async () => {
  const run = await askedRun();
  await addDecision(run);
  await restartReview(run);
  await approves(run);
  await addDecision(run, `${DECIDED}\n- And rename it.`);
  await watch(run);
  assertRoundStays(run);
});

test("HEY-325: a reviewer that stands in for a lost one is judged by the decisions it was itself briefed with", async () => {
  const run = await askedRun();
  await restartReview(run);
  await addDecision(run);
  const context = newPoolContext(run.fixture.store, run.fixture.deps({ codeHost: run.host, reviewer: run.reviewer }));
  await restartLostRereview(context, run.url);
  clock.ms += MINUTE;
  const restarted = { ...run, pool: run.fixture.restart({ codeHost: run.host, reviewer: run.reviewer }) };
  await approves(restarted);
  await watch(restarted);
  assert.equal(run.entry().phase, "finished");
});

test("HEY-325: a round with one of its two open pull requests approved stays", async () => {
  const run = await askedRun();
  const second = run.host.seedPull(REPO, 2, { head: "h2", body: "Refs NBF-1\n", settled: true, trust: "inside" }).url;
  await addDecision(run);
  await restartReview(run);
  await approves(run);
  const queue = run.fixture.store.get();
  run.fixture.store.set({ ...queue, entries: [{ ...run.entry(), review: [...(run.entry().review ?? []), { repo: "nbl-ui-netbox", url: second }] }] });
  await watch(run);
  assertRoundStays(run);
});

for (const [which, over] of [["answers feedback too", { feedback: "Rename it." }], ["was started and queued again", null]] as const) {
  test(`HEY-325: a round that ${which} stays`, async () => {
    const run = await approvedRun();
    const queue = run.fixture.store.get();
    run.fixture.store.set(over === null ? startedAndCrashed(queue) : { ...queue, entries: [{ ...run.entry(), ...over }] });
    await watch(run);
    assertRoundStays(run);
  });
}

for (const ended of ["needs-human", "crashed", "draft-pr"]) {
  test(`HEY-325: a round after a run that ended ${ended} stays, since that run may have left a question or unpushed work`, async () => {
    const run = await approvedRun(ended);
    await watch(run);
    assertRoundStays(run);
  });
}

test("HEY-325: a round stays while a person's feedback on the pull request is unanswered", async () => {
  const run = await approvedRun();
  Object.assign(run.pull, { feedback: { feedbackAt: clock.ms, authors: ["a-person"] } });
  await watch(run);
  assertRoundStays(run);
});

/** Waits for `pending`, whose failure the test reads from the board's log rather than from here. */
async function ignoringFailure(pending: Promise<unknown>): Promise<void> {
  try {
    await pending;
  } catch {
    return;
  }
}

for (const broken of ["tracker", "host"] as const) {
  test(`HEY-325: a ${broken} that cannot be read leaves the round, and says so`, async () => {
    const run = await approvedRun();
    if (broken === "tracker") run.tracker.texts = () => Promise.reject(new Error("tracker down"));
    else run.host.readReviewState = () => Promise.reject(new Error("host down"));
    const lines = await boardLogOf(async () => {
      await ignoringFailure(run.pool.watchFeedback());
      await settled();
    });
    assert.equal(run.entry().phase, "queued");
    assert.match(lines.join("\n"), new RegExp(`${broken} down.*its queued round stays`));
  });
}

/** `queue` once the round's worker started and crashed, and the round was queued again. */
function startedAndCrashed(queue: Queue): Queue {
  const started = logEvent(queue, KEY, { at: clock.ms, body: { kind: "started", model: "sonnet", effort: "high", instance: null } });
  return logEvent(started, KEY, { at: clock.ms, body: { kind: "requeued", why: "crash-retry" } });
}

test("HEY-406: an entry the board wrote for the record after the reviewer was briefed still lets its approval end the round", async () => {
  const run = await approvedRun();
  const recorded = `${DECIDED}\n- **Decision:** Arm it.`;
  await run.tracker.updateTicketText?.(KEY, { description: recorded });
  run.fixture.store.set(withBoardRecord(run.fixture.store.get(), KEY, "Arm it."));
  await watch(run);
  assert.equal(run.entry().phase, "finished");
});
