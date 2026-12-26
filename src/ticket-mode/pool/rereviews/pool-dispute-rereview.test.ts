// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the code host, the reviewer, herdr and the clock are all injected fakes; nothing is spawned
/**
 * module: HEY-277 -- a feedback round answered by a reply and no push goes to a re-review that is given the reply, then to the deciding agent, and never to a person. The shape of HEY-265 (hey-proxie/atomaut#2568): the board acts as one account,
 * and the workers' App posts `Disputes a decision:` seconds before its run ends.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { attentionItems } from "../../../mcp/needs-attention.ts";
import type { QueueRead } from "../../../mcp/board/board-reads.types.ts";
import { runStatus } from "../../board-view/pull-status-and-notes.ts";
import { reasonOf as cardOf } from "../../board-view/run-reason.ts";
import { FINDING, feedbackRun, hasNeedsYou, reasonOf, workerReplies, workerStops } from "../standoff/pool-feedback-round-fixture.ts";
import type { Run } from "../standoff/index.types.ts";
import { clock, HEAD, MINUTE, PLANNER, refusedFile, settled } from "../standoff/pool-standoff-fixture.ts";
import { queueEntryView, queueView } from "../../queue-view/queue-view.ts";
import { loadReviewerGate, takeWorkersLogin } from "../../reviewer-port/reviewer-port.ts";

const DISPUTE = "Disputes a decision: the plan keeps the 200 KB limit, and the finding asks for less.";
const SECONDS_BEFORE_THE_END = 41 - 5 / 60;

test.beforeEach(replyAsWorkersApp);
test.afterEach(() => takeWorkersLogin(null));

/** Makes the workers' App the account a worker replies as. The gate's first load takes the host's own account, so it comes first. */
async function replyAsWorkersApp(): Promise<void> {
  await loadReviewerGate();
  takeWorkersLogin("x-workers[bot]");
}

/** The board of a run, from its `fixture` and `pool`, as the queue's routes are given it. */
const boardOf = ({ fixture, pool }: Run) => ({ store: fixture.store, pool, update: () => ({ version: null, note: null, next: null }), settings: fixture.settings }) as unknown as Parameters<typeof queueView>[0];

/** The queue of `run` as the pages and `needs_attention` read it. */
const served = (run: Run): QueueRead => queueView(boardOf(run)) as unknown as QueueRead;

/** The items `needs_attention` lists for `run`. */
const listed = (run: Run) => attentionItems({ asks: [], queue: served(run), health: null }, clock.ms).filter(({ key }) => key === "NBF-1");

const statusOf = (run: Run) => runStatus(served(run).entries[0]);

/** The code host `host` answers with the comments it holds now until it is told to refresh the pull request `pull`. */
function cacheReplies({ host, pull }: Run): void {
  const cached = [...pull.replies];
  const { readReplies, refreshPull } = host;
  let isFresh = false;
  Object.assign(host, {
    refreshPull: (url: string) => { isFresh = true; refreshPull?.(url); },
    readReplies: async (url: string, asked: Parameters<typeof readReplies>[1]) => (isFresh ? readReplies(url, asked) : cached.filter(({ at, author }) => at > asked.since && asked.authors.includes(author))),
  });
}

/** A round of the workers' App that posted `text` and pushed nothing, ended. */
async function answeredRound(text: string): Promise<Run> {
  const run = await feedbackRun({ tickets: PLANNER });
  workerReplies(run, { text, minute: SECONDS_BEFORE_THE_END });
  await workerStops(run, { kind: "reviewed" });
  return run;
}

/** The review sweep that follows the round of `run`, in which the board starts the re-review of the same head. */
async function rereviewStarts(run: Run): Promise<void> {
  await run.pool.reviewNewHeads();
  await settled();
  clock.ms += MINUTE;
}

test("HEY-277: a reply by the workers' App posted seconds before the run ends is seen, though the host had cached the comments", async () => {
  const run = await feedbackRun();
  cacheReplies(run);
  workerReplies(run, { text: DISPUTE, minute: SECONDS_BEFORE_THE_END });
  await workerStops(run, { kind: "reviewed" });
  assert.equal(run.entry().outcome?.kind, "reviewed", reasonOf(run));
});

for (const phrase of ["Disputes a decision:", "Plan cannot be met:"]) {
  test(`HEY-277: a dispute reply with no push ends reviewed, and the re-review of the same head quotes it (${phrase})`, async () => {
    const run = await answeredRound(`${phrase} the plan keeps the 200 KB limit.`);
    assert.equal(run.entry().outcome?.kind, "reviewed");
    assert.equal(hasNeedsYou(run), false, "no person is notified");
    assert.deepEqual(listed(run), []);
    const before = run.reviewer.briefs.length;
    await rereviewStarts(run);
    assert.equal(run.reviewer.briefs.length, before + 1, "one re-review starts");
    assert.ok(JSON.stringify(run.reviewer.briefs.at(-1)?.rereview?.replies).includes(`${phrase} the plan keeps the 200 KB limit.`), "it is given the reply");
    assert.equal(run.pool.pullReviews()[run.url], `re-review asked by reply at ${HEAD}`);
    assert.deepEqual(listed(run), []);
  });
}

test("HEY-277: a re-review that repeats the finding sends the review and the reply to the deciding agent", async () => {
  const run = await answeredRound(DISPUTE);
  const statuses = [statusOf(run)];
  await rereviewStarts(run);
  statuses.push(statusOf(run));
  await run.refuseRereview(refusedFile("not convinced", FINDING));
  statuses.push(statusOf(run));
  clock.ms += MINUTE;
  run.fixture.store.set({ ...run.fixture.store.get(), paused: true });
  await run.pool.watchFeedback();
  statuses.push(statusOf(run));
  assert.equal(run.entry().standoff?.stage, "planner");
  assert.equal(run.entry().phase, "queued");
  assert.ok(run.entry().feedback?.includes(FINDING), "the review's text");
  assert.ok(run.entry().feedback?.includes(DISPUTE), "the worker's reply");
  assert.equal(statuses.includes("needs-you"), false, statuses.join(", "));
  assert.equal(hasNeedsYou(run), false);
  await settled();
});

test("HEY-277: a run already in Needs you for a block leaves the lane while the pool re-reviews that block, and its card says so", async () => {
  const run = await feedbackRun();
  await workerStops(run, { kind: "reviewed" });
  assert.equal(statusOf(run), "needs-you", "POSITIVE CONTROL: a round with no push and no reply is a person's");
  workerReplies(run, { text: DISPUTE, minute: 43 });
  clock.ms = 44 * MINUTE;
  await rereviewStarts(run);
  assert.equal(statusOf(run), "awaiting-review");
  assert.deepEqual(listed(run), []);
  assert.equal(cardOf(served(run).entries[0]).line, `The reviewer is looking again at a11ign/nbl-ui-netbox #1 at \`${HEAD}\``);
  assert.deepEqual(queueEntryView(boardOf(run), "NBF-1")?.entry.rereviewing, [run.url], "the run's own page is sent it too");
  await run.refuseRereview();
  assert.equal(statusOf(run), "needs-you", "the review ended with the block standing");
});
