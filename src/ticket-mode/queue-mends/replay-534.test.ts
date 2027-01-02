/**
 * HEY-693: the history of a11ign/announcement-emulator#534. Three removals for tests that fail by chance hold it, the card and the log name them, and the owner's release ends the hold so that none of the three counts again.
 */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import type { PullFeedback, QueueRemoval } from "../../plugins/contracts/code-host.ts";
import { queueFailureKey } from "../../plugins/fakes/code-host.ts";
import type { QueueHead } from "../board-view/queue-head.types.ts";
import { failedTestsOf, jobFailureOf } from "../check-failures/job-failure.ts";
import { entryWith, feedback, GROUPS, HEAD, removedFrom, URL, world } from "../pool-merge-queue/merge-queue-fixture.ts";
import { answerQueue } from "../pool-merge-queue/pool-merge-queue.ts";
import { isReleased, recordRelease, releasedAt } from "./releases.ts";
import { FIRST_LOG, SECOND_LOG, THIRD_LOG } from "./replay-534-fixture.ts";

const JOB = "runtime-browser (4)";
const SHUTS = "test_shuts_itself (test_a11_1142_after_the_turn.OpenWhileFocused.test_shuts_itself)";
const TIMER = "test_timer (test_a11_1142_after_the_turn.OpenWhileFocused.test_timer)";
const FILE = "test_a11_1142_after_the_turn.py";
const RUNS = [[53_137_254_989, 164_560_883_570], [53_149_006_029, 164_583_688_804], [53_158_669_138, 164_613_984_678]];
const jobUrl = ([run, job]: number[]) => `https://github.com/a11ign/announcement-emulator/actions/runs/${run}/job/${job}`;
const REMOVED = ["2027-01-01T12:58:02Z", "2027-01-01T14:39:27Z", "2027-01-01T16:34:31Z"].map((at, n): QueueRemoval => ({ at: Date.parse(at), reason: "failed_checks", actor: "github-merge-queue", groupCommit: GROUPS[n] }));
const LABEL_OFF = { url: URL, on: false };
const HELD_NOTE = `Held: removed from the merge queue 3 times, by test_shuts_itself, test_timer (${JOB}). To go on, push to it, or end the hold with \`release_pr\` and a reason.`;

/** #534 held at its third removal. */
async function held() {
  const board = replayed();
  let record: QueueHead | undefined;
  for (let n = 1; n <= REMOVED.length; n += 1) record = await board.watch(REMOVED.slice(0, n), record);
  return { ...board, record };
}

/** A board whose code host has the three runs of #534 and their logs. */
function replayed() {
  const runs = RUNS.map((ids) => ({ runId: ids[0], runUrl: jobUrl(ids), jobs: [{ name: JOB, step: "Run the tests", detailsUrl: jobUrl(ids) }] }));
  const logs = Object.fromEntries([FIRST_LOG, SECOND_LOG, THIRD_LOG].map((log, n) => [jobUrl(RUNS[n]), log]));
  const board = world({ runs, logs });
  const watch = async (removals: readonly QueueRemoval[], kept: QueueHead | undefined): Promise<QueueHead | undefined> => {
    const read: PullFeedback = feedback(removedFrom(...removals));
    const answer = await answerQueue(board.ctx, entryWith(kept === undefined ? undefined : { [URL]: kept }), [{ url: URL, read }]);
    return answer.heads[URL];
  };
  return { ...board, watch };
}

test("HEY-693: #534's logs name every failed test, with its file, where they named only the job", () => {
  assert.deepEqual(jobFailureOf(FIRST_LOG), { kind: "test", text: SHUTS });
  assert.deepEqual(failedTestsOf(SECOND_LOG).map(({ name, file }) => [name, file]), [[SHUTS, FILE], [TIMER, FILE]]);
  assert.deepEqual(failedTestsOf(THIRD_LOG).map(({ name }) => name), [SHUTS]);
});

test("HEY-693: #534 is held at its third removal, and its card names the tests of all three", async () => {
  const board = await held();
  assert.equal(board.record?.step, "held");
  assert.deepEqual(board.record?.tests, [{ job: JOB, name: SHUTS, file: FILE }, { job: JOB, name: TIMER, file: FILE }]);
  assert.equal(board.record?.testsTo, REMOVED[2].at);
  assert.equal(board.record?.note, HELD_NOTE);
});

test("HEY-693: a log that cannot be read keeps the job alone, and a later hold of the head reads it again", async () => {
  const board = replayed();
  board.host.checksAndClaims.logs.delete(jobUrl(RUNS[0]));
  board.host.queues.failures.delete(queueFailureKey(URL, GROUPS[1]));
  let record: QueueHead | undefined;
  for (let n = 1; n <= REMOVED.length; n += 1) record = await board.watch(REMOVED.slice(0, n), record);
  assert.deepEqual(record?.tests, [{ job: JOB }, { job: JOB, name: SHUTS, file: FILE }]);
  assert.equal(record?.testsTo, undefined, "nothing after the first unread removal is taken as read");
});

test("HEY-693: once released, #534's three removals count for nothing at this head, and the next one is a first one", async () => {
  const board = await held();
  await recordRelease(board.ctx.settings.stateDir, URL, { head: HEAD, at: REMOVED[2].at + 1 });
  assert.equal(await board.watch(REMOVED, board.record), undefined, "the held record is dropped");
  assert.deepEqual(board.host.queues.holds.at(-1), LABEL_OFF);
  assert.deepEqual([...board.host.queues.held], []);
  assert.equal(await board.watch(REMOVED, undefined), undefined, "and stays dropped");
  const again: QueueRemoval = { ...REMOVED[0], at: REMOVED[2].at + 2 };
  const record = await board.watch([...REMOVED, again], undefined);
  assert.deepEqual([record?.removals, record?.step === "held"], [1, false]);
  const counted = await board.watch([...REMOVED, again], record);
  assert.equal(counted?.removals, 1, "a record made after the release stays");
});

test("HEY-693: a second hold at the released head is a hold again, which the released one's release does not cover", async () => {
  const board = await held();
  const { stateDir } = board.ctx.settings;
  await recordRelease(stateDir, URL, { head: HEAD, at: REMOVED[2].at + 1 });
  assert.equal(isReleased(stateDir, URL, present(board.record, "the held record")), true);
  assert.equal(await board.watch(REMOVED, board.record), undefined);
  const later = REMOVED.map((removal) => ({ ...removal, at: removal.at + 86_400_000 }));
  const record = await board.watch([...REMOVED, ...later], undefined);
  assert.equal(record?.step, "held");
  assert.equal(record?.removedAt, later[2].at);
  assert.equal(isReleased(stateDir, URL, present(record, "the second hold")), false);
  const labelCalls = board.host.queues.holds.length;
  const kept = await board.watch([...REMOVED, ...later], record);
  assert.equal(kept?.step, "held");
  assert.equal(board.host.queues.holds.length, labelCalls, "the second hold's label is not lifted for the earlier release");
});

test("HEY-693: a hold asked of the code host again does not read the logs it already read", async () => {
  const board = replayed();
  board.host.queues.holdRefusal = "HTTP 403";
  let record: QueueHead | undefined;
  for (let n = 1; n <= REMOVED.length; n += 1) record = await board.watch(REMOVED.slice(0, n), record);
  const reads = () => board.host.calls.filter((call) => call.startsWith("readCheckLog")).length;
  const before = reads();
  board.host.queues.holdRefusal = null;
  const retried = await board.watch(REMOVED, record);
  assert.deepEqual([retried?.held, reads()], [true, before]);
});

test("HEY-693: a release whose label cannot be lifted keeps the record, and the next watch lifts it", async () => {
  const board = await held();
  await recordRelease(board.ctx.settings.stateDir, URL, { head: HEAD, at: REMOVED[2].at + 1 });
  board.host.queues.holdRefusal = "HTTP 403";
  const kept = await board.watch(REMOVED, board.record);
  assert.equal(kept?.step, "held");
  board.host.queues.holdRefusal = null;
  assert.equal(await board.watch(REMOVED, board.record), undefined);
});

test("HEY-693: a release at another head, and a record of releases that cannot be read, leave the hold", async () => {
  const board = await held();
  const { stateDir } = board.ctx.settings;
  await recordRelease(stateDir, URL, { head: "another", at: REMOVED[2].at + 1 });
  assert.equal(releasedAt(stateDir, URL, HEAD), undefined);
  const kept = await board.watch(REMOVED, board.record);
  assert.equal(kept?.step, "held");
  writeFileSync(join(stateDir, "tickets", "queue-mends.json"), "{");
  assert.equal(releasedAt(stateDir, URL, "another"), undefined);
  await assert.rejects(recordRelease(stateDir, URL, { head: HEAD, at: 1 }), "a record that cannot be read is not written over");
});
