// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the code host, herdr and the clock are all injected fakes; nothing is spawned
import { test } from "node:test";
import assert from "node:assert/strict";
import { createFakeCodeHost, queueFailureKey } from "../../plugins/fakes/code-host.ts";
import { type PullFeedback } from "../../plugins/contracts/code-host.ts";
import { REVIEWER_LOGIN } from "../reviewer-port/reviewer-port.ts";
import { answerQueue } from "./pool-merge-queue.ts";
import { URL, HEAD, GROUPS, MIDDLEWARE, ETARGET, removal, feedback, removedFrom, entryWith, seedQueue, readyPr, ARMED, lost, watchedWithLog, finishedRun, noRound, world } from "./merge-queue-fixture.ts";

test("A11-397: a pull request that only the reviewer approved at its head, removed from the queue for a cause the change did not make, is put back in the queue", async () => {
  const reviewerOnly = (host: ReturnType<typeof createFakeCodeHost>) => {
    seedQueue([removal(0)])(host);
    Object.assign(host.pullAt(URL)!, { feedback: {}, reviews: [{ author: REVIEWER_LOGIN, state: "APPROVED", commit: HEAD, at: 1 }] });
    host.checksAndClaims.logs.set(MIDDLEWARE, ETARGET);
    host.queues.failures.set(queueFailureKey(URL, GROUPS[0]), lost());
  };
  const run = finishedRun({ outcome: readyPr, over: {}, seed: reviewerOnly, tickets: { reviewer: "atomic" } });
  const read = await run.host.readPullFeedback(URL, "worker-bot", { alsoIgnore: [REVIEWER_LOGIN] });
  assert.deepEqual([read?.approvedAtHead, read?.verdictAtHead, read?.authors], [false, "approved", []], "the read leaves the reviewer's approval out of approvedAtHead and its reviews out of the feedback, and says its verdict");
  const log = await watchedWithLog(run);
  assert.deepEqual(run.host.stackMerges.requests, [ARMED], "the arm bot is asked once");
  assert.doesNotMatch(log, /it is not approved at this head/);
  assert.equal(run.entry().queueHeads?.[URL]?.step, "rearmed");
  assert.equal(run.entry().queueHeads?.[URL]?.rearms, 1);
  noRound(run);
});

const read = (over: Partial<PullFeedback>) => feedback(removedFrom(removal(0)), { approvedAtHead: false, verdictAtHead: "approved", reviewDecision: "approved", ...over });

test("A11-397: a pull request the queue removed is armed again on the reviewer's verdict only while GitHub's decision does not ask for changes", async () => {
  const lostRun = { logs: { [MIDDLEWARE]: ETARGET }, runs: [lost()] };
  const approved = world(lostRun);
  const answer = await answerQueue(approved.ctx, entryWith(), [{ url: URL, read: read({}) }]);
  assert.deepEqual([answer.heads[URL]?.step, answer.heads[URL]?.rearms, approved.host.stackMerges.requests], ["rearmed", 1, [ARMED]], "the reviewer's verdict approves it");
  const changes = world(lostRun);
  const refused = await answerQueue(changes.ctx, entryWith(), [{ url: URL, read: read({ reviewDecision: "changes-requested" }) }]);
  assert.deepEqual([refused.heads[URL]?.step, changes.host.stackMerges.requests], ["named", []], "GitHub asks for changes, whatever the verdict says");
  assert.match(refused.heads[URL]?.note ?? "", /not armed again: it is not approved at this head$/);
  const none = world(lostRun);
  const noneAnswer = await answerQueue(none.ctx, entryWith(), [{ url: URL, read: read({ verdictAtHead: null }) }]);
  assert.deepEqual([noneAnswer.heads[URL]?.step, none.host.stackMerges.requests], ["named", []], "no verdict at the head, and no approval by anyone else");
  const older = world(lostRun);
  const person = await answerQueue(older.ctx, entryWith(), [{ url: URL, read: read({ approvedAtHead: true, verdictAtHead: undefined }) }]);
  assert.deepEqual([person.heads[URL]?.step, older.host.stackMerges.requests], ["rearmed", [ARMED]], "a host that says no verdict still has a person's approval counted");
  const vetoed = world(lostRun);
  const vetoedAnswer = await answerQueue(vetoed.ctx, entryWith(), [{ url: URL, read: read({ approvedAtHead: true, verdictAtHead: "changes-requested" }) }]);
  assert.deepEqual([vetoedAnswer.heads[URL]?.step, vetoed.host.stackMerges.requests], ["named", []], "a person's approval is not armed over the reviewer's newer request for changes, even when GitHub's decision says nothing");
});
