/**
 * HEY-679: an approved pull request thrown out only because the merge queue's time ran out goes back by itself, with the facts of announcement-emulator #533: no round, no rerun, no hold.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import type { PullFeedback, QueueRemoval } from "../../plugins/contracts/code-host.ts";
import { writeHolds } from "../merge-holds/store.ts";
import { asked, finishedRun, noRound, PUSHED, readyPr, removal, removedFrom, URL, watching } from "../pool-merge-queue/merge-queue-fixture.ts";
import { isSpent, putBackOf, spentWords } from "./causes.ts";
import type { Run } from "./mended-on-main.types.ts";
import type { QueueReturn } from "./queue-returns.types.ts";
import { loadQueueReturns } from "./store.ts";
import { toldOfReturn } from "./told.ts";

const MINUTE = 60_000;
const WORDS = "the merge queue's time for its checks ran out";

const timedOut = (n: 0 | 1 | 2, over: Partial<QueueRemoval> = {}): QueueRemoval => removal(n, { reason: "checks_timed_out", ...over });

const pullOf = (run: Run) => present(run.host.pullAt(URL), "the pull request");
const removed = (run: Run, ...removals: QueueRemoval[]) => { pullOf(run).queue = removedFrom(...removals); };
const asks = (run: Run) => run.host.stackMerges.requests.length;
const note = (run: Run) => run.entry().queueHeads?.[URL]?.note;

/** Assert that a pull request read as `feedback` is not asked for, and that the card says `why`. */
async function assertBarred(feedback: Partial<PullFeedback>, why: RegExp): Promise<void> {
  const run = thrownOut(feedback);
  await watching(run.pool);
  assert.equal(asks(run), 0, String(why));
  assert.match(note(run) ?? "", why);
  noRound(run);
}

/** A finished run, read with `feedback`, whose pull request the queue's time ran out on. */
function thrownOut(feedback: Partial<PullFeedback> = {}): Run {
  const run = finishedRun({ outcome: readyPr });
  Object.assign(pullOf(run).feedback, feedback);
  removed(run, timedOut(0));
  return run;
}

/** What the board of `run` keeps of the removals of its pull request. */
async function keptOf(run: Run): Promise<QueueReturn> {
  const returns = await loadQueueReturns(run.fixture.settings.stateDir);
  return returns[URL];
}

test("HEY-679: it is asked back at once, with no round, no rerun and no hold, and once for the removal", async () => {
  const run = thrownOut();
  await watching(run.pool);
  assert.equal(asks(run), 1);
  assert.equal(note(run), `removed from the merge queue: ${WORDS}; the arm bot was asked to queue it again`);
  assert.equal(run.entry().queueHeads?.[URL]?.step, "rearmed");
  assert.deepEqual([asked(run.host, "rerunFailedChecks"), asked(run.host, "holdFromQueue"), asked(run.host, "readQueueFailure")], [[], [], []]);
  noRound(run);
  await watching(run.pool);
  await watching(run.fixture.restart({ codeHost: run.host }));
  assert.equal(asks(run), 1, "a restart asks once");
});

test("HEY-679: nothing asks for one that is not approved, is red, conflicts or is a fork's", async () => {
  await assertBarred({ approvedAtHead: false }, /not queued again: it is not approved at this head/);
  await assertBarred({ failing: ["test"] }, /not queued again: its own checks are red/);
  await assertBarred({ conflicting: true }, /not queued again: it conflicts with its base/);
  await assertBarred({ fromFork: true }, /not queued again: it comes from a fork/);
});

test("HEY-679: nothing asks for a draft or for one somebody holds", async () => {
  const draft = thrownOut();
  pullOf(draft).record = { draft: true };
  await watching(draft.pool);
  assert.match(note(draft) ?? "", /not queued again: it is a draft/);
  const { why } = await keptOf(draft);
  assert.equal(why, "it is a draft", "why is kept for check_in");
  const held = thrownOut();
  writeHolds(held.fixture.settings.stateDir, { [URL]: { key: "NBF-1", since: 1, review: { head: pullOf(held).head, by: "a-reviewer" } } });
  await watching(held.pool);
  assert.deepEqual([asks(draft), asks(held)], [0, 0]);
});

test("HEY-679: a removal by a person for the same reason is not answered", async () => {
  const run = thrownOut();
  removed(run, timedOut(0, { actor: "a-person" }));
  await watching(run.pool);
  assert.equal(asks(run), 0);
});

test("HEY-679: two asks for a head, then a third removal is named and starts no round; a new head starts over", async () => {
  const run = thrownOut();
  await watching(run.pool);
  removed(run, timedOut(0), timedOut(1));
  await watching(run.pool);
  assert.equal(asks(run), 2);
  removed(run, timedOut(0), timedOut(1), timedOut(2));
  await watching(run.pool);
  assert.equal(asks(run), 2);
  assert.equal(note(run), `removed from the merge queue: ${WORDS}; already put back 2 times at this head, so it is left to you`);
  noRound(run);
  Object.assign(pullOf(run), { head: PUSHED, queue: removedFrom() });
  await watching(run.pool);
  removed(run, timedOut(2));
  await watching(run.pool);
  assert.equal(asks(run), 3);
});

test("HEY-679: an ask that armed nothing for 10 minutes is named on the card with the reason", async () => {
  const run = thrownOut({ armed: false });
  await watching(run.pool);
  run.clock.at += 10 * MINUTE - 1;
  await watching(run.pool);
  assert.match(note(run) ?? "", /the arm bot was asked to queue it again$/);
  run.clock.at += 1;
  await watching(run.pool);
  assert.match(note(run) ?? "", /and it is still out: queue it by hand/);
  assert.equal(asks(run), 1);
  noRound(run);
});

test("HEY-679: what check_in says of a timeout: asked, still out, barred and spent", () => {
  const entry: QueueReturn = { head: "h", at: 1, timedOut: true, returned: { at: 0, after: 1 }, putBack: [1] };
  assert.equal(toldOfReturn(entry, 10 * MINUTE - 1), `${WORDS}; put back at 00:00Z`);
  assert.equal(toldOfReturn(entry, 10 * MINUTE), `${WORDS}; the arm bot was asked at 00:00Z and it is still out: queue it by hand`);
  assert.equal(toldOfReturn({ head: "h", at: 1, timedOut: true, why: "it is a draft" }, 0), `${WORDS}; not put back: it is a draft`);
  assert.equal(toldOfReturn({ ...entry, at: 3, putBack: [1, 2] }, 0), `${WORDS}; already put back 2 times at this head, so it is left to you`);
  assert.equal(toldOfReturn({ ...entry, at: 2 }, 0), WORDS, "a second removal not yet answered");
});

test("HEY-679: the put-backs are kept by removal, and a refused ask is not counted", async () => {
  const run = thrownOut();
  run.host.stackMerges.requestRefusal = "HTTP 502";
  await watching(run.pool);
  const refused = await keptOf(run);
  assert.deepEqual([refused.putBack, refused.returned], [undefined, undefined]);
  run.host.stackMerges.requestRefusal = null;
  run.clock.at += 15 * MINUTE;
  await watching(run.pool);
  const kept = await keptOf(run);
  assert.deepEqual(kept.putBack, [timedOut(0).at]);
});

test("HEY-679: a head put back for a timeout is still put back once for jobs GitHub could not start", () => {
  const unstarted = { jobs: ["suite"], cause: null, runUrl: "u" };
  assert.equal(isSpent({ head: "h", at: 2, unstarted, putBack: [1] }), false);
  assert.equal(isSpent({ head: "h", at: 3, unstarted, putBack: [1, 2] }), true);
  assert.equal(isSpent({ head: "h", at: 2, unstarted, putBack: [1], unstartedAsked: true }), true);
});

test("HEY-679: a put-back kept before they were listed still counts", () => {
  const earlier: QueueReturn = { head: "h", at: 2, timedOut: true, returned: { at: 1, after: 1 } };
  assert.deepEqual(putBackOf(earlier), [1]);
  assert.equal(isSpent(earlier), false);
  assert.equal(isSpent({ ...earlier, unstarted: { jobs: ["suite"], cause: null, runUrl: "u" } }), true);
});

test("HEY-679: a second removal that is barred is named at once, though the first was asked for", async () => {
  const run = thrownOut();
  await watching(run.pool);
  Object.assign(pullOf(run).feedback, { conflicting: true });
  removed(run, timedOut(0), timedOut(1));
  await watching(run.pool);
  assert.equal(run.entry().queueHeads?.[URL]?.step, "named");
  const { why } = await keptOf(run);
  assert.equal(why, "it conflicts with its base", "why is kept for check_in beside the earlier put-back");
});

test("HEY-679: a head put back once for unstarted jobs and once for a timeout is said to be put back 2 times", () => {
  assert.equal(spentWords({ head: "h", at: 3, timedOut: true, putBack: [1, 2], unstartedAsked: true }), "already put back 2 times at this head, so it is left to you");
});
