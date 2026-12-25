// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the code host and the clock are injected fakes; nothing is spawned
/** module: HEY-361 -- a ticket's pull request the arm bot was asked about and that is still out of the queue is asked for once more */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { PullFeedback } from "../../plugins/contracts/code-host.ts";
import { NOT_ARMED_WHY } from "../board-view/not-merging.ts";
import type { QueueHead } from "../board-view/queue-head.types.ts";
import { answerQueue } from "./pool-merge-queue.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { OutAtOptions, RerunPassedRun, World } from "./rearm-confirmed.types.ts";
import { ARMED, entryWith, feedback, HEAD, PUSHED, removal, removedFrom, REPO, RUN, URL, world } from "./merge-queue-fixture.ts";

const TEN_MINUTES = 10 * 60_000;

const outAt = ({ removals = [removal(0)], ...over }: OutAtOptions = {}) => feedback(removedFrom(...removals), { armed: false, ...over });

async function assertNoSecondAsk(read: PullFeedback): Promise<void> {
  const { run, heads } = await rerunPassed();
  run.clock.at += TEN_MINUTES;
  await watch(run, heads, read);
  assert.equal(run.host.stackMerges.requests.length, 1);
}

/** A head whose merge group's rerun has passed, so the first watch asks the arm bot. */
async function rerunPassed(): Promise<RerunPassedRun> {
  const run = world({ readsRuns: true });
  run.host.ciRuns.runs.set(`${REPO}#${RUN}`, { status: "completed", conclusion: "success" } as never);
  const retrying: QueueHead = { head: HEAD, step: "retrying", removals: 1, jobs: ["middleware"], retried: true, retry: { at: run.clock.at, runs: [RUN], candidates: [] } };
  const heads = await watch(run, { [URL]: retrying });
  assert.deepEqual(run.host.stackMerges.requests, [ARMED]);
  return { run, heads };
}

/** One watch of the pull request over the `context` of a world, from the records `heads` and the `read`, giving the records it leaves. */
async function watch({ ctx: context }: World, heads: Readonly<Record<string, QueueHead>>, read = outAt()): Promise<Readonly<Record<string, QueueHead>>> {
  const answer = await answerQueue(context, entryWith(heads), [{ url: URL, read }]);
  return answer.heads;
}

test("a rerun that passes and leaves the pull request out and unarmed is asked for once more after ten minutes, then no more", async () => {
  const { run, heads } = await rerunPassed();
  run.clock.at += TEN_MINUTES - 1;
  const early = await watch(run, heads);
  assert.equal(run.host.stackMerges.requests.length, 1, "within ten minutes");
  run.clock.at += 1;
  const second = await watch(run, early);
  assert.deepEqual(run.host.stackMerges.requests, [ARMED, ARMED]);
  assert.match(second[URL]?.note ?? "", /still out of the merge queue and unarmed 10 minutes after the arm bot was asked; the arm bot was asked to arm it again \(2 of 2\)$/);
  run.clock.at += TEN_MINUTES;
  const spent = await watch(run, second);
  assert.match(spent[URL]?.note ?? "", /not armed again: the arm bot was asked 2 times at this head already$/);
  run.clock.at += TEN_MINUTES;
  assert.deepEqual(await watch(run, spent), spent, "said once");
  assert.equal(run.host.stackMerges.requests.length, 2);
});

test("a round that pushed nothing is confirmed the same way", async () => {
  const run = world();
  const afterRound: QueueHead = { head: HEAD, step: "round", removals: 1, jobs: ["middleware"], roundStarted: true };
  const asked = await watch(run, { [URL]: afterRound });
  run.clock.at += TEN_MINUTES;
  await watch(run, asked);
  assert.deepEqual(run.host.stackMerges.requests, [ARMED, ARMED]);
});

test("no second ask of one that is armed, queued, removed by a person, or whose host does not say whether it is armed", async () => {
  const dequeued = removal(1, { reason: "manual", actor: "someone", groupCommit: null });
  const reads = [outAt({ armed: true }), feedback({ queued: true, removals: [removal(0)] }, { armed: false }), outAt({ removals: [removal(0), dequeued] }), outAt({ armed: undefined })];
  for (const read of reads) await assertNoSecondAsk(read);
});


test("auto-merge turned off again after it was seen on is not turned back on", async () => {
  const { run, heads } = await rerunPassed();
  const armed = await watch(run, heads, outAt({ armed: true }));
  run.clock.at += TEN_MINUTES;
  await watch(run, armed);
  assert.equal(run.host.stackMerges.requests.length, 1);
});

test("a new head after a removal is asked for once when it has been approved and unarmed for 15 minutes", async () => {
  const { run, heads } = await rerunPassed();
  const now = run.clock.at;
  const unarmed = { [URL]: { head: PUSHED, notMerging: NOT_ARMED_WHY, unarmedSince: now - 16 * 60_000 } };
  const entry = { ...entryWith(heads), pullHeads: unarmed } as unknown as Entry;
  const context = { ...run.ctx, mergeFlows: new Map([[REPO, { flow: true }]]) } as unknown as PoolContext;
  const read = feedback(removedFrom(), { armed: false, head: PUSHED });
  const firstAnswer = await answerQueue(context, entry, [{ url: URL, read }]);
  const first = firstAnswer.heads;
  await answerQueue(context, { ...entry, queueHeads: first }, [{ url: URL, read }]);
  assert.deepEqual(run.host.stackMerges.requests, [ARMED, ARMED]);
});

test("a removal after the last ask armed nothing is still read and answered, and the card is cleared once it is queued", async () => {
  const { run, heads } = await rerunPassed();
  run.clock.at += TEN_MINUTES;
  const second = await watch(run, heads);
  run.clock.at += TEN_MINUTES;
  const spent = await watch(run, second);
  const queued = await watch(run, spent, feedback({ queued: true, removals: [removal(0)] }, { armed: false }));
  assert.equal(queued[URL]?.note, undefined);
  const again = await answerQueue(run.ctx, entryWith(spent), [{ url: URL, read: outAt({ removals: [removal(0), removal(1)] }) }]);
  assert.notEqual(again.feedback, null, "the second removal starts a round");
});

test("a removal that follows the ask is not taken for an ask that armed nothing", async () => {
  const run = world();
  const afterRound: QueueHead = { head: HEAD, step: "round", removals: 1, jobs: ["middleware"], roundStarted: true };
  const asked = await watch(run, { [URL]: afterRound });
  const roundAtWork = { ...entryWith(asked), outcome: { kind: "needs-human", reason: "?" } } as unknown as Entry;
  const removedAnswer = await answerQueue(run.ctx, roundAtWork, [{ url: URL, read: outAt({ removals: [removal(0), removal(1)] }) }]);
  const removed = removedAnswer.heads;
  run.clock.at += TEN_MINUTES;
  await watch(run, removed, outAt({ removals: [removal(0), removal(1)] }));
  assert.deepEqual(run.host.stackMerges.requests, [ARMED]);
});
