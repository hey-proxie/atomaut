import assert from "node:assert/strict";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { PullFeedback, QueueRemoval } from "../../plugins/contracts/code-host.ts";
import type { QueueHead } from "../board-view/queue-head.types.ts";
import { holdEndOf } from "../merge-holds/ends.ts";
import { writeHolds } from "../merge-holds/store.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { ARM_CONFIRM_MS } from "../pr-state-machine/merge-queue-types.ts";
import { logOf, recordedFailure, WORDS } from "../queue-returns/fixture.ts";
import { asked, DRIFT, entryWith, failure, feedback, GATE, GROUPS, HEAD, MIDDLEWARE, PUSHED, removal, removedFrom, RUN_URL, RUNNER_LOST, STEP, URL, world } from "./merge-queue-fixture.ts";
import { answerQueue, HOLD_AFTER } from "./pool-merge-queue.ts";
import type { ReasonNamedCase } from "./pool-merge-queue.types.ts";

const removedRead = (...removals: QueueRemoval[]) => feedback(removedFrom(...removals));

test("A11-264: a failed_checks removal starts a round with the merge_group run's errors", async () => {
  const { ctx: context, host } = world();
  const answer = await answerQueue(context, entryWith(), [{ url: URL, read: removedRead(removal(0)) }]);
  assert.equal(answer.feedback, [
    `${URL} was removed from the merge queue at 2026-10-25T11:59:08Z because its merge_group run failed (${RUN_URL}). The failure is on the result of merging it with main, not on its own head, whose checks are green.`,
    `middleware failed at step "${STEP}":`,
    "  dependabot-config: FAIL .github/dependabot.yml drifted from the template (- committed, + generated):",
    "Merge main in, reproduce the failure, fix it, and push.",
    "If nothing in your change causes it, push nothing and say so: the board asks the arm bot to arm the pull request again.",
  ].join("\n"), "the failing job and step, its error lines, that it is the merged result's, and what to do, also when there is nothing to fix; the roll-up gate behind it is left out");
  assert.equal(answer.conflict, null);
  assert.deepEqual(answer.heads, { [URL]: { head: HEAD, step: "round", removals: 1, jobs: ["middleware"], roundStarted: true } });
  assert.deepEqual(answer.withoutRound, {}, "and a round that is not queued is not recorded as answered");
  assert.deepEqual(asked(host, "readQueueFailure"), [`readQueueFailure ${URL} ${GROUPS[0]}`], "the run behind that removal's merge group");
  assert.deepEqual(host.queues.holds, [], "one removal holds nothing");
});

test("A11-264: the round is briefed with the roll-up gate alone when no other job failed, and says when the run or a log could not be read", async () => {
  const onlyGate = world({ runs: [failure([{ name: "gate", step: "Every job ran, and ran clean", detailsUrl: GATE }])] });
  const gate = await answerQueue(onlyGate.ctx, entryWith(), [{ url: URL, read: removedRead(removal(0)) }]);
  assert.match(gate.feedback ?? "", /^gate failed at step "Every job ran, and ran clean":$/m);
  const noRun = world({ runs: [null] });
  const unread = await answerQueue(noRun.ctx, entryWith(), [{ url: URL, read: removedRead(removal(0)) }]);
  assert.match(unread.feedback ?? "", /because its merge_group run failed\. The failure is on the result of merging it with main[^\n]*\nIts merge_group run could not be read, so the failing job is not named\.\nMerge main in/);
  assert.equal(unread.heads[URL]?.step, "round", "the round still starts");
  const noLog = world({ logs: {} });
  const noLogAnswer = await answerQueue(noLog.ctx, entryWith(), [{ url: URL, read: removedRead(removal(0)) }]);
  assert.match(noLogAnswer.feedback ?? "", /^middleware failed at step "The Dependabot config is what the toolchain generates"; its log could not be read\.$/m);
  const noJobs = world({ runs: [failure([])] });
  const noJobsAnswer = await answerQueue(noJobs.ctx, entryWith(), [{ url: URL, read: removedRead(removal(0)) }]);
  assert.match(noJobsAnswer.feedback ?? "", /^The run names no failing job\.$/m);
});

test("A11-264: the brief says its own head is red too when it is, and leaves the head's checks to the red-check round", async () => {
  const { ctx: context } = world();
  const red = feedback(removedFrom(removal(0)), { failing: ["test"], failures: [{ name: "test", detailsUrl: null }] });
  const briefAnswer = await answerQueue(context, entryWith(), [{ url: URL, read: red }]);
  const brief = briefAnswer.feedback ?? "";
  assert.match(brief, /not on its own head\.\n/, "it does not claim the head's checks are green");
});

test("A11-264: every failed job failing for an infrastructure reason starts no round and reruns nothing; a code host that cannot ask the arm bot names it on the card", async () => {
  const plain = world({ logs: { [MIDDLEWARE]: RUNNER_LOST }, runs: [failure([{ name: "middleware", step: STEP, detailsUrl: MIDDLEWARE }])] });
  const host = { ...plain.host, requestStackMerge: undefined } as unknown as PoolContext["codeHost"];
  const answer = await answerQueue({ codeHost: host, now: () => 0, settings: { stateDir: temporaryDirectory("merge-queue-") } } as unknown as PoolContext, entryWith(), [{ url: URL, read: removedRead(removal(0)) }]);
  assert.equal(answer.feedback, null);
  assert.deepEqual(answer.heads[URL], { head: HEAD, step: "named", removals: 1, jobs: ["middleware"], note: "removed from the merge queue: middleware failed for an infrastructure reason (a runner was lost or a rate limit was hit)" });
  assert.deepEqual(answer.withoutRound, answer.heads, "and the record is kept without a round, so the card names it");
  assert.deepEqual(plain.host.checksAndClaims.reruns, [], "a rerun does not put a pull request back in the queue, so nothing is rerun");
});

test("A11-264: a job the code failed gets the round, and a job the infrastructure failed beside it is named in it", async () => {
  const { ctx: context } = world({ logs: { [MIDDLEWARE]: DRIFT, [GATE]: RUNNER_LOST }, runs: [failure([{ name: "middleware", step: STEP, detailsUrl: MIDDLEWARE }, { name: "lint", step: null, detailsUrl: GATE }])] });
  const briefAnswer = await answerQueue(context, entryWith(), [{ url: URL, read: removedRead(removal(0)) }]);
  const brief = briefAnswer.feedback ?? "";
  assert.match(brief, /^middleware failed at step /m);
  assert.match(brief, /^lint also failed in the merge group for an infrastructure reason \(a runner was lost or a rate limit was hit\): that is not a fault in your change, so leave it\.$/m);
});

test("A11-264: a repeat without a new push does not re-arm", async () => {
  const { ctx: context, host } = world();
  const read = removedRead(removal(0), removal(1), removal(2));
  const answered: Record<string, QueueHead> = { [URL]: { head: HEAD, step: "round", removals: 1, jobs: ["middleware"] } };
  const third = await answerQueue(context, entryWith(answered), [{ url: URL, read }]);
  assert.deepEqual([third.feedback, third.conflict], [null, null], "no second round for a head the board answered");
  assert.deepEqual(host.queues.holds, [{ url: URL, on: true }], "the pull request is held from the arm bot");
  assert.deepEqual(third.heads[URL], { head: HEAD, step: "held", removals: 3, jobs: ["middleware"], tests: [{ job: "middleware" }], testsTo: removal(2).at, removedAt: removal(2).at, held: true, note: "Held: removed from the merge queue 3 times, by middleware. To go on, push to it, or end the hold with `release_pr` and a reason.", roundStarted: true, roundEnded: true });
  assert.deepEqual(host.stackMerges.requests, [], "a pull request held from the arm bot is not given to it");
  assert.deepEqual(third.withoutRound, third.heads);
  const runsRead = [GROUPS[2], ...GROUPS].map((group) => `readQueueFailure ${URL} ${group}`);
  assert.deepEqual(asked(host, "readQueueFailure"), runsRead, "the jobs are those of the newest removal's run, and then each counted removal is read for its tests");
  const again = await answerQueue(context, entryWith(third.heads), [{ url: URL, read }]);
  assert.deepEqual([again.heads, host.queues.holds.length, asked(host, "readQueueFailure").length], [third.heads, 1, runsRead.length], "the next watch asks nothing more and holds nothing twice");
  assert.equal(HOLD_AFTER, 3, "more than twice is the third");
});

test("A11-264: two removals hold nothing, and the count on the record follows the removals", async () => {
  const { ctx: context, host } = world();
  const answered: Record<string, QueueHead> = { [URL]: { head: HEAD, step: "round", removals: 1, jobs: ["middleware"] } };
  const second = await answerQueue(context, entryWith(answered), [{ url: URL, read: removedRead(removal(0), removal(1)) }]);
  assert.deepEqual([second.feedback, host.queues.holds], [null, []]);
  assert.deepEqual(second.heads[URL], { head: HEAD, step: "rearmed", removals: 2, jobs: ["middleware"], roundStarted: true, roundEnded: true, rearms: 1, rearmAskedAt: 1_000_000,
    note: "removed from the merge queue: its round ended with no push and it is still out of the queue; the arm bot was asked to arm it again (1 of 2)" }, "a record written before A11-295 is a round the board started: its end is handled once, here");
});

test("A11-264: a third removal found at the first look starts the round and holds the pull request", async () => {
  const { ctx: context, host } = world();
  const answer = await answerQueue(context, entryWith(), [{ url: URL, read: removedRead(removal(0), removal(1), removal(2)) }]);
  assert.match(answer.feedback ?? "", /^middleware failed at step /m, "the newest removal's run is the round's");
  assert.deepEqual(host.queues.holds, [{ url: URL, on: true }]);
  assert.deepEqual(answer.heads[URL], { head: HEAD, step: "held", removals: 3, jobs: ["middleware"], tests: [{ job: "middleware" }], testsTo: removal(2).at, removedAt: removal(2).at, held: true, note: "Held: removed from the merge queue 3 times, by middleware. To go on, push to it, or end the hold with `release_pr` and a reason.", roundStarted: true });
  assert.deepEqual(answer.withoutRound, {}, "the round is not recorded as answered until it is queued");
});

test("A11-264: a hold the code host refuses is said on the card and asked for again on the next watch", async () => {
  const { ctx: context, host } = world();
  host.queues.holdRefusal = "Resource not accessible by integration (HTTP 403)";
  const answered: Record<string, QueueHead> = { [URL]: { head: HEAD, step: "round", removals: 1, jobs: ["middleware"] } };
  const read = removedRead(removal(0), removal(1), removal(2));
  const refused = await answerQueue(context, entryWith(answered), [{ url: URL, read }]);
  assert.deepEqual(refused.heads[URL], { head: HEAD, step: "held", removals: 3, jobs: ["middleware"], tests: [{ job: "middleware" }], testsTo: removal(2).at, removedAt: removal(2).at, held: false, roundStarted: true, roundEnded: true,
    note: "removed from the merge queue 3 times, by middleware, and could not be held from the queue (Resource not accessible by integration (HTTP 403))" });
  assert.deepEqual(host.stackMerges.requests, [], "a pull request that is to be held is not given to the arm bot while the label is off");
  host.queues.holdRefusal = null;
  const retried = await answerQueue(context, entryWith(refused.heads), [{ url: URL, read }]);
  assert.deepEqual([retried.heads[URL]?.held, retried.heads[URL]?.note, host.queues.holds], [true, "Held: removed from the merge queue 3 times, by middleware. To go on, push to it, or end the hold with `release_pr` and a reason.", [{ url: URL, on: true }]]);
  const plain = { ...host, holdFromQueue: undefined } as unknown as PoolContext["codeHost"];
  const plainAnswer = await answerQueue({ codeHost: plain, now: () => 0, settings: { stateDir: temporaryDirectory("merge-queue-") } } as unknown as PoolContext, entryWith(answered), [{ url: URL, read }]);
  assert.match(plainAnswer.heads[URL]?.note ?? "", /could not be held from the queue \(the code host cannot hold a pull request\)/, "a code host that cannot hold says so");
});

test("A11-264: the hold lifts when the head changes", async () => {
  const { ctx: context, host } = world();
  const held: Record<string, QueueHead> = { [URL]: { head: HEAD, step: "held", removals: 3, jobs: ["middleware"], held: true, note: "Held: removed from the merge queue 3 times, by middleware. To go on, push to it, or end the hold with `release_pr` and a reason." } };
  host.queues.held.add(URL);
  const same = await answerQueue(context, entryWith(held), [{ url: URL, read: removedRead(removal(0), removal(1), removal(2)) }]);
  assert.deepEqual([same.heads, host.queues.holds], [held, []], "the same head keeps the hold, and asks nothing");
  const moved = await answerQueue(context, entryWith(held), [{ url: URL, read: feedback(removedFrom(), { head: PUSHED }) }]);
  assert.deepEqual(host.queues.holds, [{ url: URL, on: false }], "the label is taken off");
  assert.deepEqual([moved.heads, moved.feedback, moved.conflict], [{}, null, null], "and the record is dropped");
  assert.deepEqual([...host.queues.held], [], "the pull request is no longer held");
});

test("A11-264: a hold that cannot be lifted keeps the record, says so on the card, and is asked for again on the next watch", async () => {
  const { ctx: context, host } = world();
  const held: Record<string, QueueHead> = { [URL]: { head: HEAD, step: "held", removals: 3, jobs: ["middleware"], held: true, note: "Held: removed from the merge queue 3 times, by middleware. To go on, push to it, or end the hold with `release_pr` and a reason." } };
  host.queues.holdRefusal = "Resource not accessible by integration (HTTP 403)";
  const stuck = await answerQueue(context, entryWith(held), [{ url: URL, read: feedback(removedFrom(), { head: PUSHED }) }]);
  assert.deepEqual(stuck.heads[URL], { ...held[URL], note: "removed from the merge queue 3 times, by middleware, and the hold could not be lifted after the push (Resource not accessible by integration (HTTP 403))" });
  host.queues.holdRefusal = null;
  const lifted = await answerQueue(context, entryWith(stuck.heads), [{ url: URL, read: feedback(removedFrom(), { head: PUSHED }) }]);
  assert.deepEqual([lifted.heads, host.queues.holds], [{}, [{ url: URL, on: false }]]);
});

test("A11-264: a head that moved off a record that held nothing drops it without touching the label, and answers a removal at the new head afresh", async () => {
  const { ctx: context, host } = world();
  const answered: Record<string, QueueHead> = { [URL]: { head: HEAD, step: "round", removals: 1, jobs: ["middleware"] } };
  const quiet = await answerQueue(context, entryWith(answered), [{ url: URL, read: feedback(removedFrom(), { head: PUSHED }) }]);
  assert.deepEqual([quiet.heads, host.queues.holds], [{}, []]);
  const pushedRead = feedback(removedFrom(removal(2)), { head: PUSHED });
  const removedAgain = await answerQueue(context, entryWith(answered), [{ url: URL, read: pushedRead }]);
  assert.match(removedAgain.feedback ?? "", /^middleware failed at step /m, "a removal after the push is a new head's, and starts a round");
  assert.equal(removedAgain.heads[URL]?.head, PUSHED);
});

test("A11-264: a head only named for another reason is still owed the round a removal for failed checks gets", async () => {
  const { ctx: context } = world();
  const manual = await answerQueue(context, entryWith(), [{ url: URL, read: removedRead(removal(0, { reason: "manual", actor: "a-person", groupCommit: null })) }]);
  assert.equal(manual.feedback, null);
  const then = await answerQueue(context, entryWith(manual.heads), [{ url: URL, read: removedRead(removal(0, { reason: "manual", actor: "a-person", groupCommit: null }), removal(1)) }]);
  assert.match(then.feedback ?? "", /^middleware failed at step /m, "the failed removal after it starts the round");
  assert.deepEqual(then.heads[URL], { head: HEAD, step: "round", removals: 1, jobs: ["middleware"], roundStarted: true });
  const lost = failure([{ name: "middleware", step: STEP, detailsUrl: MIDDLEWARE }]);
  const infra = world({ logs: { [MIDDLEWARE]: RUNNER_LOST }, runs: [lost, lost] });
  const named = await answerQueue(infra.ctx, entryWith(), [{ url: URL, read: removedRead(removal(0)) }]);
  const afterInfra = await answerQueue(infra.ctx, entryWith(named.heads), [{ url: URL, read: removedRead(removal(0), removal(1)) }]);
  assert.equal(afterInfra.feedback, null, "a head put back in the queue for an infrastructure failure is not owed one");
});

test("A11-264: a conflict removal starts a conflict round", async () => {
  const { ctx: context, host } = world();
  const conflicting = removal(0, { reason: "merge_conflict", groupCommit: null });
  const answer = await answerQueue(context, entryWith(), [{ url: URL, read: feedback(removedFrom(conflicting)) }]);
  assert.equal(answer.feedback, null, "it is a conflict, not red checks");
  assert.equal(answer.conflict, [`${URL} conflicts with its base branch main.`, "The merge queue removed it at 2026-10-25T11:59:08Z because of it (merge_conflict). Merge main in, resolve the conflict, and push."].join("\n"),
    "the sentence a conflict round is recognised by, then why the queue named it");
  assert.deepEqual(answer.heads[URL], { head: HEAD, step: "round", removals: 0 });
  assert.deepEqual(answer.withoutRound, {});
  assert.deepEqual([asked(host, "readQueueFailure"), host.queues.holds], [[], []], "no run is read for a conflict");
  const repeat = await answerQueue(context, entryWith(answer.heads), [{ url: URL, read: feedback(removedFrom(conflicting)) }]);
  assert.deepEqual([repeat.conflict, repeat.heads], [null, answer.heads], "and once for the head");
});

test("A11-264: another reason is named on the card", async () => {
  const { ctx: context, host } = world();
  for (const [reason, actor, note] of [
    ["timeout", "github-merge-queue", "removed from the merge queue: timeout"],
    ["a_new_reason", null, "removed from the merge queue: a_new_reason"],
    ["manual", "a-person", "removed from the merge queue by a-person: manual"],
  ] as const) await assertReasonNamedOnCard({ ctx: context, reason, actor, note });
  assert.deepEqual([asked(host, "readQueueFailure"), host.queues.holds], [[], []]);
});

async function assertReasonNamedOnCard({ ctx: context, reason, actor, note }: ReasonNamedCase): Promise<void> {
  const answer = await answerQueue(context, entryWith(), [{ url: URL, read: removedRead(removal(0, { reason, actor, groupCommit: null })) }]);
  assert.deepEqual([answer.feedback, answer.conflict], [null, null], `${reason}: no round`);
  assert.deepEqual(answer.heads[URL], { head: HEAD, step: "named", removals: 0, note }, reason);
  assert.deepEqual(answer.withoutRound, answer.heads, `${reason}: the record is kept without a round`);
}

test("A11-264: a host that does not say what the queue did, a pull request in the queue, and one no longer open change nothing the entry holds", async () => {
  const { ctx: context, host } = world();
  const kept: Record<string, QueueHead> = { [URL]: { head: HEAD, step: "held", removals: 3, held: true, note: "removed from the merge queue 3 times" } };
  const keptOne = await answerQueue(context, entryWith(kept), [{ url: URL, read: feedback(undefined, { head: PUSHED }) }]);
  assert.deepEqual(keptOne.heads, kept, "no timeline is not no removals: the hold stays, and nothing is lifted");
  const keptTwo = await answerQueue(context, entryWith(kept), [{ url: URL, read: feedback({ queued: true, removals: [removal(0)] }) }]);
  assert.deepEqual(keptTwo.heads, kept, "in the queue now: nothing to answer");
  const keptThree = await answerQueue(context, entryWith(kept), []);
  assert.deepEqual(keptThree.heads, {}, "a pull request that is no longer open is dropped");
  assert.deepEqual([asked(host, "readQueueFailure"), host.queues.holds], [[], []]);
});

/** A pool over runs that are, for each merge group in turn, `runs` ("unstarted" for run 52299569802), and the answer to the removals `removals` with the record `known`. */
async function removedWith(runs: readonly ("unstarted" | "real")[]) {
  const unstarted = await recordedFailure();
  const on = world({ runs: runs.map((kind) => (kind === "unstarted" ? unstarted : failure())) });
  const answered = (count: number, known?: QueueHead) => answerQueue(on.ctx, entryWith(known === undefined ? undefined : { [URL]: known }), [{ url: URL, read: removedRead(...([0, 1, 2] as const).slice(0, count).map((n) => removal(n))) }]);
  return { ...on, answered };
}

const logsRead = (host: Parameters<typeof asked>[0]) => asked(host, "readCheckLog");

test("HEY-545: a run's pull request GitHub could not start a job for is put back with no round, no rerun and no log, and counts toward no limit", async () => {
  const { answered, host } = await removedWith(["unstarted"]);
  const answers: Awaited<ReturnType<typeof answered>>[] = [];
  const log = await logOf(async () => { answers.push(await answered(1)); });
  const first = answers[0];
  assert.deepEqual([first.feedback, first.conflict, host.stackMerges.requests.length], [null, null, 1]);
  assert.ok(log.includes(`A11-232: a11ign/announcement-emulator #18 at c3f2b457: ${WORDS}; the arm bot was asked to queue it again`), log);
  assert.deepEqual(first.heads[URL], { head: HEAD, step: "rearmed", removals: 0, note: `removed from the merge queue: ${WORDS}; the arm bot was asked to queue it again` });
  assert.deepEqual([host.checksAndClaims.reruns, logsRead(host), host.queues.holds], [[], [], []]);
});

test("HEY-545: a head whose first two removals had other causes is still put back, and a second time for this one is only named", async () => {
  const { answered, host } = await removedWith(["real", "real", "unstarted"]);
  const known: QueueHead = { head: HEAD, step: "round", removals: 2, rearms: 2, jobs: ["middleware"], roundStarted: true, roundEnded: true };
  const third = await answered(3, known);
  assert.deepEqual([host.stackMerges.requests.length, third.feedback, host.queues.holds], [1, null, []]);
  assert.deepEqual([third.heads[URL].removals, third.heads[URL].rearms], [2, 2], "neither count moved");
  assert.equal(asked(host, "readQueueFailure").length, 1);

  const twice = await removedWith(["unstarted", "unstarted"]);
  const first = await twice.answered(1);
  const second = await twice.answered(2, first.heads[URL]);
  assert.deepEqual([twice.host.stackMerges.requests.length, second.feedback, twice.host.checksAndClaims.reruns], [1, null, []]);
  assert.equal(second.heads[URL].note, `removed from the merge queue: ${WORDS}; already put back once at this head, so it is left to you`);
  assert.equal(second.heads[URL].step, "named");
});

test("HEY-545: the removal the board put back after counts toward no hold of a later real failure", async () => {
  const { answered, host } = await removedWith(["unstarted", "real", "real"]);
  const first = await answered(1);
  const second = await answered(2, first.heads[URL]);
  assert.match(second.feedback ?? "", /^middleware failed at step /m);
  assert.equal(second.heads[URL].removals, 1);
  await answered(3, second.heads[URL]);
  assert.deepEqual(host.queues.holds, [], "two real removals hold nothing");
});

test("HEY-545: a real failure is judged once: its run is read once in the pass that answers it", async () => {
  const { answered, host } = await removedWith(["real"]);
  const first = await answered(1);
  assert.match(first.feedback ?? "", /^middleware failed at step /m);
  assert.equal(asked(host, "readQueueFailure").length, 1);
  assert.equal(host.stackMerges.requests.length, 0);
});

test("HEY-545: a run's pull request held for an unanswered ask is not sent to the arm bot, and is once the hold is gone", async () => {
  const { answered, host, ctx } = await removedWith(["unstarted"]);
  writeHolds(ctx.settings.stateDir, { [URL]: { key: "A11-232", since: 1, ask: { text: "post it?", at: 1 } } } as never);
  const held = await answered(1);
  assert.equal(host.stackMerges.requests.length, 0);
  writeHolds(ctx.settings.stateDir, {});
  await answered(1, held.heads[URL]);
  assert.equal(host.stackMerges.requests.length, 1);
});

test("HEY-545: a run's card drops the note once the pull request is queued again, and says when the ask armed nothing", async () => {
  const { answered, host, clock, ctx } = await removedWith(["unstarted"]);
  const first = await answered(1);
  const read = (over: Partial<PullFeedback>) => answerQueue(ctx, entryWith(first.heads), [{ url: URL, read: { ...removedRead(removal(0)), ...over } }]);
  const queued = await read({ queue: { queued: true, removals: [removal(0)] } });
  assert.equal(queued.heads[URL].note, undefined);
  clock.at += ARM_CONFIRM_MS;
  const still = await read({ armed: false });
  assert.match(still.heads[URL].note ?? "", /; not queued again: the arm bot was asked at .* and it is still out: queue it by hand$/);
  assert.equal(host.stackMerges.requests.length, 1);
});

test("HEY-545: a run's card keeps the ask while it may still arm, and a head held from the arm bot or in a round keeps its step", async () => {
  const { answered, host, ctx } = await removedWith(["unstarted"]);
  const first = await answered(1);
  const unarmed = await answerQueue(ctx, entryWith(first.heads), [{ url: URL, read: { ...removedRead(removal(0)), armed: false } }]);
  assert.match(unarmed.heads[URL].note ?? "", /; the arm bot was asked to queue it again$/);
  assert.equal(host.stackMerges.requests.length, 1);
  const inRound = await removedWith(["unstarted"]);
  const round = await inRound.answered(1, { head: HEAD, step: "round", removals: 1 });
  assert.equal(round.heads[URL].step, "round");
  const onHold = await removedWith(["unstarted"]);
  const held = await onHold.answered(1, { head: HEAD, step: "held", removals: 3, held: true });
  assert.deepEqual([held.heads[URL].step, onHold.host.stackMerges.requests.length], ["held", 0]);
  assert.match(held.heads[URL].note ?? "", /not queued again: it is held from the arm bot$/);
});

test("HEY-545: a head held that the pull request has moved off is the machine's, and a watch with no timeline is left alone", async () => {
  const { answered } = await removedWith(["unstarted"]);
  const released = await answered(1, { head: PUSHED, step: "held", removals: 3, held: true });
  assert.doesNotMatch(released.heads[URL].note ?? "", /the arm bot was asked to queue it again/);
  const unread = world();
  const none = await answerQueue(unread.ctx, entryWith(), [{ url: URL, read: feedback(undefined) }]);
  assert.deepEqual([none.heads, asked(unread.host, "readQueueFailure")], [{}, []]);
});

test("HEY-545: a round over a run with one unstarted job beside a real one reads no log of the unstarted one", async () => {
  const recorded = await recordedFailure();
  const mixed = failure([{ name: "middleware", step: STEP, detailsUrl: MIDDLEWARE }, { name: "suite (3)", step: null, detailsUrl: recorded.jobs[0].detailsUrl, unstarted: { cause: null } }]);
  const on = world({ runs: [mixed] });
  await answerQueue(on.ctx, entryWith(), [{ url: URL, read: removedRead(removal(0)) }]);
  const logs = asked(on.host, "readCheckLog");
  assert.equal(logs.length, 1);
  assert.ok(!logs[0].includes("161742794100"), logs[0]);
});

test("HEY-585: the release after a push records when the hold ended, and none when the host refused it or the board holds it too", async () => {
  const held: Record<string, QueueHead> = { [URL]: { head: HEAD, step: "held", removals: 3, held: true, note: "removed" } };
  const push = [{ url: URL, read: feedback(removedFrom(), { head: PUSHED }) }];
  const refused = world();
  refused.host.queues.holdRefusal = "HTTP 403";
  await answerQueue(refused.ctx, entryWith(held), push);
  assert.equal(await holdEndOf(refused.ctx.settings.stateDir, URL), undefined);
  const round = world();
  writeHolds(round.ctx.settings.stateDir, { [URL]: { key: "A11-232", since: 1 } });
  await answerQueue(round.ctx, entryWith(held), push);
  assert.equal(await holdEndOf(round.ctx.settings.stateDir, URL), undefined);
  const lifted = world();
  await answerQueue(lifted.ctx, entryWith(held), push);
  assert.equal(await holdEndOf(lifted.ctx.settings.stateDir, URL), lifted.ctx.now());
});
