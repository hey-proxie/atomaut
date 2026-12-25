// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the code host, herdr and the clock are all injected fakes; nothing is spawned
import { test } from "node:test";
import assert from "node:assert/strict";
import { queueFailureKey } from "../../plugins/fakes/code-host.ts";
import { type PullFeedback, type QueueRemoval } from "../../plugins/contracts/code-host.ts";
import { queueNote } from "../board-view/run-reason.ts";
import type { QueueHead } from "../board-view/queue-head.types.ts";
import { registryCause } from "../pool-checks/pool-checks.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { answerQueue, MAX_REARMS } from "./pool-merge-queue.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { UnarmedReason, UnarmedRoundCase } from "./arm-bot-rearms.types.ts";
import { type Entry } from "../queue/queue-entries-and-outcomes.ts";
import { URL, HEAD, PUSHED, GROUPS, MIDDLEWARE, GATE, STEP, stamped, DRIFT, ETARGET, RUNNER_LOST, removal, failure, feedback, removedFrom, entryWith, NOW, PR, watching, seedQueue, readyPr, needsHuman, afterRound, ARMED, lost, watchedWithLog, finishedRun, noRound, world } from "./merge-queue-fixture.ts";

const removedRead = (...removals: QueueRemoval[]): PullFeedback => feedback(removedFrom(...removals));
const read = (over: Partial<PullFeedback>) => feedback(removedFrom(removal(0)), over);

test("A11-295: an ETARGET install failure behind a removal puts the approved pull request back in the queue once, with no round, and logs both", async () => {
  const run = finishedRun({
    outcome: readyPr,
    over: {},
    seed: (host) => {
      seedQueue([removal(0)])(host);
      host.checksAndClaims.logs.set(MIDDLEWARE, ETARGET);
      host.queues.failures.set(queueFailureKey(URL, GROUPS[0]), lost());
    },
  });
  const log = await watchedWithLog(run);
  assert.deepEqual(run.host.stackMerges.requests, [ARMED], "the arm workflow is dispatched once for the pull request");
  noRound(run);
  assert.match(log, /NBF-1: https:\/\/github\.com\/a11ign\/announcement-emulator\/pull\/18 was removed from the merge queue: middleware failed for an infrastructure reason \(the package registry did not serve a version the install asked for\); the arm bot was asked to arm it again \(1 of 2\) level=info$/m, "the removal and the re-arm are logged");
  assert.deepEqual(run.entry().queueHeads?.[URL], { head: HEAD, step: "rearmed", removals: 1, jobs: ["middleware"], rearms: 1, rearmAskedAt: NOW,
    note: "removed from the merge queue: middleware failed for an infrastructure reason (the package registry did not serve a version the install asked for); the arm bot was asked to arm it again (1 of 2)" });
  await watching(run.pool);
  assert.deepEqual(run.host.stackMerges.requests, [ARMED], "the same removal is not answered again by the next watch");
  assert.deepEqual(run.host.checksAndClaims.reruns, [], "nothing is rerun");
});

test("A11-295: a registry 5xx, a lost runner and a job that failed while the runner was set up are each a removal the change did not cause", async () => {
  const registry503 = stamped(["npm error code E503", "npm error 503 Service Unavailable - GET https://registry.npmjs.org/@typescript-eslint%2ftypes", "##[error]Process completed with exit code 1."]);
  const refusedConnection = stamped(["npm error code ECONNRESET", "npm error network aborted", "npm error network This is a problem related to network connectivity."]);
  for (const [what, log, step] of [["a registry 503", registry503, STEP], ["a reset connection", refusedConnection, STEP], ["a lost runner", RUNNER_LOST, STEP], ["a job that failed at Set up job", stamped(["Fetching the repository"]), "Set up job"]] as const) await assertRemovalRearmed(what, log, step);
  assert.equal(registryCause(DRIFT), null, "a failing check of the code is not the registry's");
  assert.equal(registryCause(stamped(["npm test", "npm error Lifecycle script `test` failed with error:", "npm error code ELIFECYCLE"])), null, "nor is an npm script that failed");
  const manyErrors = Array.from({ length: 13 }, (_, n) => `at step ${n}: error`);
  assert.equal(registryCause(stamped(["npm error notarget No matching version found for left-pad@9.9.9.", ...manyErrors])), null, "nor is an old line above the log's end");
});

test("A11-295: at most two re-arms for a head: the third removal starts a round, and holds the pull request", async () => {
  const { ctx: context, host } = world({ logs: { [MIDDLEWARE]: ETARGET }, runs: [lost(), lost(), lost()] });
  const one = await answerQueue(context, entryWith(), [{ url: URL, read: removedRead(removal(0)) }]);
  const two = await answerQueue(context, entryWith(one.heads), [{ url: URL, read: removedRead(removal(0), removal(1)) }]);
  assert.deepEqual([one.feedback, two.feedback, one.heads[URL]?.rearms, two.heads[URL]?.rearms, host.stackMerges.requests], [null, null, 1, 2, [ARMED, ARMED]], `${MAX_REARMS} re-arms, no round`);
  const three = await answerQueue(context, entryWith(two.heads), [{ url: URL, read: removedRead(removal(0), removal(1), removal(2)) }]);
  assert.match(three.feedback ?? "", /^middleware failed at step "The Dependabot config is what the toolchain generates":\n  npm error code ETARGET$/m, "the third removal starts a worker round, which is shown the install's lines");
  assert.match(three.feedback ?? "", /Every job that failed did so before your code ran, and the pull request was removed again after the board asked the arm bot to arm it 2 times\./);
  assert.doesNotMatch(three.feedback ?? "", /push nothing/, "and the pull request is held, so it is not told the board will arm it again");
  assert.deepEqual(host.stackMerges.requests, [ARMED, ARMED], "and the arm bot is not asked a third time");
  assert.deepEqual([three.heads[URL]?.step, three.heads[URL]?.rearms, three.heads[URL]?.roundStarted, host.queues.holds], ["held", 2, true, [{ url: URL, on: true }]]);
});

test("a review comment at the head (tickets.reviewComments, code host 4.1) is no approval: the arm bot is not asked, as for a head nobody reviewed", async () => {
  const commented = world({ logs: { [MIDDLEWARE]: ETARGET }, runs: [lost()] });
  const approvalRead = feedback(removedFrom(removal(0)), { approvedAtHead: false, verdictAtHead: null, commentReviewAtHead: { author: "ci-bot", at: 1, url: `${URL}#issuecomment-1` } });
  const answer = await answerQueue(commented.ctx, entryWith(), [{ url: URL, read: approvalRead }]);
  assert.deepEqual([answer.feedback, answer.heads[URL]?.step, commented.host.stackMerges.requests], [null, "named", []]);
  assert.match(answer.heads[URL]?.note ?? "", /not armed again: it is not approved at this head$/);
});

test("A11-295: a removal that is the change's, a pull request that is not approved or conflicts, and a code host that cannot ask are not given to the arm bot", async () => {
  const lostRun = { logs: { [MIDDLEWARE]: ETARGET }, runs: [lost()] };
  const mixed = world({ logs: { [MIDDLEWARE]: DRIFT, [GATE]: ETARGET }, runs: [failure([{ name: "middleware", step: STEP, detailsUrl: MIDDLEWARE }, { name: "lint", step: null, detailsUrl: GATE }])] });
  const mixedAnswer = await answerQueue(mixed.ctx, entryWith(), [{ url: URL, read: read({}) }]);
  assert.match(mixedAnswer.feedback ?? "", /^middleware failed at step /m, "a job the code failed beside the registry's is a round");
  assert.deepEqual(mixed.host.stackMerges.requests, []);
  const unapproved = world(lostRun);
  const answer = await answerQueue(unapproved.ctx, entryWith(), [{ url: URL, read: read({ approvedAtHead: false }) }]);
  assert.deepEqual([answer.feedback, answer.heads[URL]?.step, unapproved.host.stackMerges.requests], [null, "named", []], "not approved at this head");
  assert.match(answer.heads[URL]?.note ?? "", /not armed again: it is not approved at this head$/);
  const changes = world(lostRun);
  const changesAnswer = await answerQueue(changes.ctx, entryWith(), [{ url: URL, read: read({ approvedAtHead: true, reviewDecision: "changes-requested" }) }]);
  assert.deepEqual([changesAnswer.heads[URL]?.step, changes.host.stackMerges.requests], ["named", []], "GitHub asks for changes");
  const conflicting = world(lostRun);
  const conflictingAnswer = await answerQueue(conflicting.ctx, entryWith(), [{ url: URL, read: read({ conflicting: true }) }]);
  assert.deepEqual([conflictingAnswer.heads[URL]?.step, conflicting.host.stackMerges.requests], ["named", []], "it conflicts with its base");
});

test("A11-295: an arm bot that cannot be asked is said on the card and asked again by the next watch", async () => {
  const run = finishedRun({
    outcome: readyPr,
    over: {},
    seed: (host) => {
      seedQueue([removal(0)])(host);
      host.checksAndClaims.logs.set(MIDDLEWARE, ETARGET);
      host.queues.failures.set(queueFailureKey(URL, GROUPS[0]), lost());
    },
  });
  run.host.stackMerges.requestRefusal = "workflow not found (HTTP 404)";
  await watching(run.pool);
  assert.match(queueNote(run.entry() as never) ?? "", /the arm bot could not be asked to arm it again \(workflow not found \(HTTP 404\)\), asked again next watch$/);
  assert.equal(run.entry().queueHeads?.[URL]?.rearms, undefined, "a refused ask is not counted");
  run.host.stackMerges.requestRefusal = null;
  await watching(run.pool);
  assert.deepEqual(run.host.stackMerges.requests, [ARMED], "asked again, once");
  assert.deepEqual([run.entry().queueHeads?.[URL]?.step, run.entry().queueHeads?.[URL]?.rearms, run.entry().queueHeads?.[URL]?.refused], ["rearmed", 1, undefined]);
  await watching(run.pool);
  assert.equal(run.host.stackMerges.requests.length, 1, "and not again");
});

/**
 * The state of a run whose round for the removal has ended: finished again, the record of the round carried through it, the head the same.
 * @param over the fields the record holds beyond the round's own, such as its counts or its re-arms
 */
const afterItsRound = (over: Partial<QueueHead> = {}): Record<string, QueueHead> => ({ [URL]: { head: HEAD, step: "round", removals: 1, jobs: ["middleware"], roundStarted: true, ...over } });

test("A11-295: a round that ends with no push and the pull request still out of the queue puts it back, and logs why it was not in the queue", async () => {
  const run = finishedRun({ outcome: readyPr, over: { queueHeads: afterItsRound() }, seed: seedQueue([removal(0)]) });
  const log = await watchedWithLog(run);
  assert.deepEqual(run.host.stackMerges.requests, [ARMED], "the arm bot is asked");
  assert.match(log, /NBF-1: https:\/\/github\.com\/a11ign\/announcement-emulator\/pull\/18 was removed from the merge queue: its round ended with no push and it is still out of the queue; the arm bot was asked to arm it again \(1 of 2\)/);
  assert.deepEqual(run.entry().queueHeads?.[URL], { head: HEAD, step: "rearmed", removals: 1, jobs: ["middleware"], roundStarted: true, roundEnded: true, rearms: 1, rearmAskedAt: NOW,
    note: "removed from the merge queue: its round ended with no push and it is still out of the queue; the arm bot was asked to arm it again (1 of 2)" });
  noRound(run);
  await watching(run.pool);
  assert.equal(run.host.stackMerges.requests.length, 1, "the round's end is handled once");
  const removedAgain = finishedRun({ outcome: readyPr, over: { queueHeads: run.entry().queueHeads }, seed: seedQueue([removal(0), removal(1)]) });
  await watching(removedAgain.pool);
  assert.deepEqual([removedAgain.host.stackMerges.requests, removedAgain.entry().queueHeads?.[URL]?.rearms, removedAgain.entry().rounds], [[ARMED], 2, undefined], "removed again, it is put back a second time, with no second round");
  const third = finishedRun({ outcome: readyPr, over: { queueHeads: removedAgain.entry().queueHeads }, seed: seedQueue([removal(0), removal(1), removal(2)]) });
  await watching(third.pool);
  assert.deepEqual([third.host.stackMerges.requests, third.host.queues.holds, third.entry().rounds, third.entry().queueHeads?.[URL]?.step], [[], [{ url: URL, on: true }], undefined, "held"], "the third removal holds it, and nothing arms it");
});

test("A11-295: a worker round for a removal that ends reviewed with nothing pushed ends with the pull request back in the queue", async () => {
  const run = finishedRun({ outcome: readyPr, over: {}, seed: seedQueue([removal(0)]) });
  await watching(run.pool);
  assert.equal(run.entry().rounds, 1, "the code's failure starts a round");
  assert.deepEqual(run.host.stackMerges.requests, [], "and the arm bot is not asked while it runs");
  const ended = { ...run.entry(), phase: "finished", finishedAt: NOW, workspace: undefined, outcome: { kind: "reviewed", prs: [PR] } } as unknown as Entry;
  run.fixture.store.set({ ...run.fixture.store.get(), entries: [ended] });
  const log = await watchedWithLog(run);
  assert.deepEqual(run.host.stackMerges.requests, [ARMED], "the round's end re-arms it");
  assert.match(log, /its round ended with no push and it is still out of the queue; the arm bot was asked to arm it again/);
  assert.equal(run.entry().rounds, 1, "with no second round");
});

test("A11-295: a round that ends with the pull request not armed again says why in the log: held, not approved, spent re-arms, a pushed head", async () => {
  const reasons: UnarmedReason[] = [
    ["held", { step: "held", held: true, removals: 3, note: "removed from the merge queue 3 times: middleware" }, (host) => seedQueue([removal(0), removal(1), removal(2)])(host), /not armed again: it is held from the arm bot/],
    ["not approved", {}, (host) => { seedQueue([removal(0)])(host); Object.assign(host.pullAt(URL)!, { feedback: { approvedAtHead: false } }); }, /not armed again: it is not approved at this head/],
    ["re-arms spent", { rearms: 2, roundEnded: true, removals: 0 }, (host) => seedQueue([removal(0), removal(1)])(host), /not armed again: the arm bot was asked 2 times at this head already/],
  ];
  for (const [what, record, seed, expected] of reasons) await assertRoundEndsUnarmed({ what, record, seed, expected });
  const pushed = finishedRun({ outcome: readyPr, over: { queueHeads: afterItsRound() }, seed: seedQueue([], PUSHED) });
  await watching(pushed.pool);
  assert.deepEqual(pushed.host.stackMerges.requests, [], "a round that pushed leaves the arming to the new head");
});

test("A11-295: an arm bot that refuses does not stop the hold at the third removal, and a person's removal is not armed", async () => {
  const { ctx: context, host } = world({ logs: { [MIDDLEWARE]: ETARGET }, runs: [lost(), lost(), lost()] });
  host.stackMerges.requestRefusal = "workflow not found (HTTP 404)";
  const one = await answerQueue(context, entryWith(), [{ url: URL, read: removedRead(removal(0)) }]);
  assert.equal(one.heads[URL]?.refused, "workflow not found (HTTP 404)");
  const retried = await answerQueue(context, entryWith(one.heads), [{ url: URL, read: removedRead(removal(0)) }]);
  assert.equal(host.stackMerges.requests.length, 0, "refused every time");
  assert.equal(host.calls.filter((call) => call.startsWith("requestStackMerge")).length, 2, "and asked again by the next watch");
  const manual = await answerQueue(context, entryWith(retried.heads), [{ url: URL, read: removedRead(removal(0), removal(1, { reason: "manual", actor: "a-person", groupCommit: null })) }]);
  assert.equal(host.calls.filter((call) => call.startsWith("requestStackMerge")).length, 2, "a person's removal is not asked of the arm bot");
  const two = await answerQueue(context, entryWith(retried.heads), [{ url: URL, read: removedRead(removal(0), removal(1), removal(2)) }]);
  assert.match(two.feedback ?? "", /^middleware failed at step /m, "the third removal starts the round whatever the arm bot said");
  assert.deepEqual([two.heads[URL]?.step, host.queues.holds, manual.heads[URL]?.refused], ["held", [{ url: URL, on: true }], "workflow not found (HTTP 404)"]);
});

test("A11-295: a round handed back at the cap, and one that ended asking a person, leave the pull request to the person", async () => {
  const capped = finishedRun({ outcome: needsHuman, over: { ...afterRound, rounds: 3 }, seed: seedQueue([removal(0)]) });
  await watching(capped.pool);
  await watching(capped.pool);
  assert.deepEqual([capped.entry().handedBack !== undefined, capped.host.stackMerges.requests], [true, []], "handed back: the person decides");
  const asking = finishedRun({ outcome: needsHuman, over: { ...afterRound, queueHeads: afterItsRound() }, seed: seedQueue([removal(0)]) });
  await watching(asking.pool);
  assert.deepEqual(asking.host.stackMerges.requests, [], "a worker that asked a question is waiting for the answer");
});

test("A11-295: a code host that cannot ask the arm bot keeps the round for a registry error, and a brief promises a re-arm only when the board will make one", async () => {
  const plain = world({ logs: { [MIDDLEWARE]: ETARGET }, runs: [lost()] });
  const host = { ...plain.host, requestStackMerge: undefined } as unknown as PoolContext["codeHost"];
  const answer = await answerQueue({ codeHost: host, now: () => 0, settings: { stateDir: temporaryDirectory("merge-queue-") } } as unknown as PoolContext, entryWith(), [{ url: URL, read: removedRead(removal(0)) }]);
  assert.match(answer.feedback ?? "", /^middleware failed at step "The Dependabot config is what the toolchain generates":\n  npm error code ETARGET$/m, "as before A11-295: the code's round");
  assert.doesNotMatch(answer.feedback ?? "", /push nothing/, "and it is not told the board will arm the pull request again");
  const asks = world();
  const asksOnce = await answerQueue(asks.ctx, entryWith(), [{ url: URL, read: removedRead(removal(0)) }]);
  assert.match(asksOnce.feedback ?? "", /push nothing and say so: the board asks the arm bot to arm the pull request again\.$/, "a pull request that will be armed again is told so");
  const asksThrice = await answerQueue(asks.ctx, entryWith(), [{ url: URL, read: removedRead(removal(0), removal(1), removal(2)) }]);
  assert.doesNotMatch(asksThrice.feedback ?? "", /push nothing/, "a held one is not");
});

test("A11-295: a pull request back in the queue drops the card's note, and pnpm's registry errors are the registry's", async () => {
  const { ctx: context } = world({ logs: { [MIDDLEWARE]: ETARGET }, runs: [lost()] });
  const one = await answerQueue(context, entryWith(), [{ url: URL, read: removedRead(removal(0)) }]);
  const queued = await answerQueue(context, entryWith(one.heads), [{ url: URL, read: feedback({ queued: true, removals: [removal(0)] }) }]);
  assert.deepEqual(queued.heads[URL], { head: HEAD, step: "rearmed", removals: 1, jobs: ["middleware"], rearms: 1 });
  assert.equal(registryCause(" ERR_PNPM_NO_MATCHING_VERSION  No matching version found for @typescript-eslint/types@8.72.1 while fetching it from https://registry.npmjs.org/"), "the package registry did not serve a version the install asked for");
  assert.equal(registryCause(" ERR_PNPM_FETCH_503  GET https://registry.npmjs.org/x: Service Unavailable - 503"), "the package registry did not serve a version the install asked for");
});

async function assertRemovalRearmed(what: string, log: string, step: string): Promise<void> {
  const { ctx: context, host } = world({ logs: { [MIDDLEWARE]: log }, runs: [lost(step)] });
  const answer = await answerQueue(context, entryWith(), [{ url: URL, read: removedRead(removal(0)) }]);
  assert.deepEqual([answer.feedback, answer.heads[URL]?.step, host.stackMerges.requests], [null, "rearmed", [ARMED]], what);
}

async function assertRoundEndsUnarmed({ what, record, seed, expected }: UnarmedRoundCase): Promise<void> {
  const run = finishedRun({ outcome: readyPr, over: { queueHeads: afterItsRound(record) }, seed });
  const log = await watchedWithLog(run);
  assert.match(log, expected, what);
  assert.match(log, /was removed from the merge queue: (its round ended with no push and it is still out of the queue|it was removed again after its round)/, `${what}: and the round's end is in the line`);
  assert.deepEqual(run.host.stackMerges.requests, [], `${what}: nothing is asked of the arm bot`);
}
