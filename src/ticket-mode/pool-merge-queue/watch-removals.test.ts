import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { type QueueRemoval } from "../../plugins/contracts/code-host.ts";
import type { QueueHead } from "../board-view/queue-head.types.ts";
import { queueNote } from "../board-view/run-reason.ts";
import { type Outcome } from "../queue/queue-entries-and-outcomes.ts";
import { afterRound, finishedRun, HEAD, needsHuman, PR, PUSHED, readyPr, removal, RUN_URL, seedQueue, URL, watching } from "./merge-queue-fixture.ts";

test("A11-264: a run Ready to merge whose pull request the queue removed gets a round that names the merge_group run's errors, and the head is recorded as answered", async () => {
  const run = finishedRun({ outcome: readyPr, over: {}, seed: seedQueue([removal(0)]) });
  await watching(run.pool);
  const entry = run.entry();
  assert.equal(entry.rounds, 1, "one round");
  assert.deepEqual(entry.review, [PR], "for the pull request");
  assert.match(entry.feedback ?? "", new RegExp(String.raw`^${URL} was removed from the merge queue at 2026-10-25T11:59:08Z because its merge_group run failed \(${RUN_URL}\)\.`));
  assert.match(entry.feedback ?? "", /^middleware failed at step "The Dependabot config is what the toolchain generates":\n {2}dependabot-config: FAIL /m);
  assert.deepEqual(entry.queueHeads, { [URL]: { head: HEAD, step: "round", removals: 1, jobs: ["middleware"], roundStarted: true } }, "carried into the round, so the same removal is not answered again");
});

test("A11-264: a run that ended needs-human gets the same round, and at the round cap is handed to a person with the removal named", async () => {
  const run = finishedRun({ outcome: needsHuman, over: afterRound, seed: seedQueue([removal(0)]) });
  await watching(run.pool);
  assert.equal(run.entry().rounds, 1);
  assert.match(run.entry().feedback ?? "", /was removed from the merge queue at /);
  const capped = finishedRun({ outcome: needsHuman, over: { ...afterRound, rounds: 3 }, seed: seedQueue([removal(0)]) });
  await watching(capped.pool);
  assert.equal(capped.entry().phase, "finished", "no round at the cap");
  assert.match(capped.entry().handedBack ?? "", /^The pull requests keep getting feedback: the board answered 3 rounds on its own and stopped\. Respond to review starts another\. The latest: .*was removed from the merge queue/s);
  assert.deepEqual(capped.entry().queueHeads?.[URL]?.step, "round", "and the removal is answered, not asked again");
});

test("A11-264: a conflict removal starts a conflict round for a run Ready to merge and for one that ended needs-human, and none at the cap of the second", async () => {
  const conflict = removal(0, { reason: "merge_conflict", groupCommit: null });
  for (const [kind, outcome] of [["Ready to merge", readyPr], ["needs-human", needsHuman]] as const) await assertConflictRoundStarts(kind, outcome, conflict);
  const capped = finishedRun({ outcome: needsHuman, over: { ...afterRound, rounds: 3 }, seed: seedQueue([conflict]) });
  await watching(capped.pool);
  assert.deepEqual([capped.entry().phase, capped.entry().handedBack, capped.entry().queueHeads], ["finished", undefined, undefined], "a conflict needs a round left: at the cap nothing is queued and nothing is recorded, so it is asked again");
});

test("A11-264: a repeat without a new push does not re-arm: the pull request is held, the card says so, and no second round starts", async () => {
  const record: Record<string, QueueHead> = { [URL]: { head: HEAD, step: "round", removals: 1, jobs: ["middleware"] } };
  const run = finishedRun({ outcome: readyPr, over: { queueHeads: record }, seed: seedQueue([removal(0), removal(1), removal(2)]) });
  await watching(run.pool);
  const entry = run.entry();
  assert.deepEqual([entry.phase, entry.rounds], ["finished", undefined], "no second round");
  assert.deepEqual(run.host.queues.holds, [{ url: URL, on: true }], "the label is put on");
  assert.equal(queueNote(entry as never), "Held: removed from the merge queue 3 times, by middleware. To go on, push to it, or end the hold with `release_pr` and a reason.", "the card says so");
  await watching(run.pool);
  assert.equal(run.host.queues.holds.length, 1, "a later watch holds nothing twice");
});

test("A11-264: the hold lifts when the head changes, and the record goes with it", async () => {
  const held: Record<string, QueueHead> = { [URL]: { head: HEAD, step: "held", removals: 3, jobs: ["middleware"], held: true, note: "Held: removed from the merge queue 3 times, by middleware. To go on, push to it, or end the hold with `release_pr` and a reason." } };
  const run = finishedRun({
    outcome: readyPr,
    over: { queueHeads: held },
    seed: (host) => {
      host.queues.held.add(URL);
      seedQueue([], PUSHED)(host);
    },
  });
  await watching(run.pool);
  assert.deepEqual(run.host.queues.holds, [{ url: URL, on: false }]);
  const queueHeadsRecord = present(run.entry().queueHeads, "the queue heads record of the run");
  assert.equal(run.entry().queueHeads === undefined || Object.keys(queueHeadsRecord).length === 0, true, "the record is dropped");
  assert.equal(queueNote(run.entry() as never), null);
});

test("A11-264: another reason is named on the card and starts no round", async () => {
  const run = finishedRun({ outcome: readyPr, over: {}, seed: seedQueue([removal(0, { reason: "timeout", groupCommit: null })]) });
  await watching(run.pool);
  assert.deepEqual([run.entry().phase, run.entry().rounds], ["finished", undefined]);
  assert.equal(queueNote(run.entry() as never), "removed from the merge queue: timeout");
  const written = JSON.stringify(run.entry());
  await watching(run.pool);
  assert.equal(JSON.stringify(run.entry()), written, "a later watch rewrites nothing");
});

test("A11-264: a code host that reads no queue leaves the watch as it was", async () => {
  const run = finishedRun({ outcome: readyPr, over: {}, seed: (host) => { Object.assign(present(host.pullAt(URL), "the pull request at the url"), { queue: undefined }); } });
  await watching(run.pool);
  assert.deepEqual([run.entry().phase, run.entry().queueHeads, run.host.calls.filter((call) => call.startsWith("readQueueFailure"))], ["finished", undefined, []]);
});

async function assertConflictRoundStarts(kind: string, outcome: Outcome, conflict: QueueRemoval): Promise<void> {
  const run = finishedRun({ outcome, over: afterRound, seed: seedQueue([conflict]) });
  await watching(run.pool);
  assert.equal(run.entry().rounds, 1, kind);
  assert.match(run.entry().feedback ?? "", new RegExp(String.raw`^${URL} conflicts with its base branch main\.\nThe merge queue removed it at `), kind);
}
