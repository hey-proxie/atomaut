/** HEY-225: a person's Queue continues any merged partial run the board's sweep left, and retry, respond and close point at it. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { fakePullUrl } from "../../../plugins/fakes/code-host.ts";
import { startedWorkOf } from "../../repo-holds/owning-board.ts";
import { queueOnChoice } from "../person-actions/queue-rechoose.ts";
import { respondRefusal } from "../person-actions/queue-respond-refusal.ts";
import { retryRefusal } from "../person-actions/queue-retry-refusal.ts";
import type { Entry, Queue } from "../queue-entries-and-outcomes.ts";
import { planDone } from "../queue-transitions/plan-done.ts";
import type { RefusedContinuation } from "./queue-next-pass.types.ts";
import { continuationOf, queueToContinue } from "./queue-next-step.ts";
import { loopDoneStep } from "./queue-pass-ending.ts";

const PR = fakePullUrl("a11ign/agent-org", 172);
const ENDED_STEP_2 = "steps 3-5 remain";

/** A11-761 as the board held it after PR 172 merged: finished on a partial ready-pr, `over` set over it. */
const merged = (over: Record<string, unknown> = {}): Entry => ({
  ticket: { key: "A11-761", branch: "a11-761" }, repos: ["agent-org"], model: "opus", effort: "high", phase: "finished", finishedAt: 100,
  outcome: { kind: "ready-pr", prs: [{ repo: "a11ign/agent-org", url: PR }], partial: ENDED_STEP_2 }, partial: ENDED_STEP_2, pullStates: { [PR]: "merged" }, ...over,
}) as unknown as Entry;

const queueOf = (...entries: Entry[]): Queue => ({ entries, max: 3, paused: false }) as unknown as Queue;
const NO_STEP = { partial: "the settings page", declared: { kind: "partial", remains: "the settings page", urls: [PR] } };

test("HEY-225: a merged partial run whose words give a range continues as the step after the one before the range", () => {
  assert.deepEqual(continuationOf(merged()), { step: { step: 2, of: 5, prs: [PR] } });
});

test("HEY-225: a merged partial run whose ticket the tracker completed, or whose bodies are unread, continues on Queue", () => {
  assert.deepEqual(continuationOf(merged({ partial: "step 1 of 3", trackerState: "completed", completedBy: "person" })), { step: { step: 1, of: 3, prs: [PR] } }, "tracker Completed");
  assert.deepEqual(continuationOf(merged({ partial: "step 1 of 3", declared: undefined })), { step: { step: 1, of: 3, prs: [PR] } }, "bodies unread");
});

test("HEY-225: a merged partial run with no countable step continues with what remains and what merged", () => {
  assert.deepEqual(continuationOf(merged(NO_STEP)), { remains: "the settings page", prs: [PR] });
  assert.deepEqual(continuationOf(merged({ ...NO_STEP, partial: "step 3 of 3: the docs" })), { remains: "step 3 of 3: the docs", prs: [PR] }, "the last step named");
});

test("HEY-225: Queue refuses a Closes merge, a canceled ticket, a duplicate and a parked run, each with its sentence, and continues a repeating pass as its next one (HEY-301)", () => {
  const refused = (over: Record<string, unknown>) => (continuationOf(merged(over)) as RefusedContinuation).refused;
  assert.equal(refused({ declared: { kind: "closes", urls: [PR] } }), "A11-761's merged pull requests declared Closes, so they were reviewed as the whole ticket: file what remains as its own ticket");
  assert.equal(refused({ trackerState: "canceled" }), "A11-761's ticket is canceled in the tracker: reopen it first, then queue it");
  assert.equal(refused({ trackerState: "duplicate" }), "A11-761's ticket is closed as a duplicate in the tracker: reopen it first, then queue it");
  assert.deepEqual(continuationOf(merged({ partial: "pass 2 of step 3 (repeats)" })), { remains: "pass 3 of step 3 (repeats)", prs: [PR] });
  assert.equal(refused({ workspace: "w1", pane: "w1:p1" }), "A11-761 still holds its workspace: close it first, then queue it");
});

test("HEY-225: a run that is no merged partial run is not a continuation", () => {
  assert.equal(continuationOf(merged({ phase: "queued" })), null, "not finished");
  assert.equal(continuationOf(merged({ partial: undefined })), null, "no declaration");
  assert.equal(continuationOf(merged({ outcome: { kind: "needs-human", reason: "x" } })), null, "not a pull request result");
  assert.equal(continuationOf(merged({ pullStates: { [PR]: "open" } })), null, "its pull request is open");
});

test("HEY-225: queue on a merged partial run queues it, and on a continuation with no step stores what remains", () => {
  const ticket = { key: "A11-761" } as never;
  const choice = { model: "opus", effort: "high" };
  const stepped = queueOnChoice(queueOf(merged()), { tickets: [ticket], choice, now: 200, planFirst: null, keepExisting: true });
  assert.deepEqual([stepped.choices[0].outcome, stepped.choices[0].step, stepped.queue.entries[0].phase], ["next-step", { step: 3, of: 5 }, "queued"]);
  const unnamed = queueOnChoice(queueOf(merged(NO_STEP)), { tickets: [ticket], choice, now: 200, planFirst: null, keepExisting: true });
  const [answer] = unnamed.choices;
  assert.deepEqual([answer.outcome, answer.step, answer.remains, answer.merged, unnamed.queue.entries[0].phase], ["next-step", undefined, "the settings page", [PR], "queued"]);
  assert.deepEqual(unnamed.queue.entries[0].continues, { prs: [PR], remains: "the settings page" });
  const closes = queueOnChoice(queueOf(merged({ declared: { kind: "closes", urls: [PR] } })), { tickets: [ticket], choice, now: 200, planFirst: null, keepExisting: true });
  assert.deepEqual([closes.choices[0].outcome, closes.queue.entries[0].phase], ["finished", "finished"]);
  assert.match(closes.choices[0].why ?? "", /declared Closes/);
});

test("HEY-225: retry and respond on a merged partial run say to queue it", () => {
  const entry = merged();
  const words = "A11-761's partial pull requests merged: queue it to start what remains (step 3 of 5)";
  assert.equal(queueToContinue(entry), words);
  assert.equal(retryRefusal(entry), words);
  assert.equal(respondRefusal("A11-761", entry, []), words);
  assert.equal(respondRefusal("A11-761", merged({ trackerState: "completed" }), []), words, "the tracker's Completed branch too");
  assert.equal(retryRefusal(merged({ declared: { kind: "closes", urls: [PR] } })), "A11-761 ended with its result, ready-pr: retried, it would only make its pull requests again", "a Closes merge keeps its sentence");
  assert.equal(respondRefusal("A11-761", merged({ trackerState: "canceled" }), []), "A11-761's ticket is closed in the tracker, so there is nothing to respond to");
});

test("HEY-225: a person's Queue still starts the step that remains for a finished run of any outcome kind, and starts no bare continuation for one that is no pull request result", () => {
  const needsHuman = { outcome: { kind: "needs-human", reason: "x" }, opened: [{ repo: "a11ign/agent-org", url: PR }] };
  assert.deepEqual(continuationOf(merged({ ...needsHuman, partial: "step 1 of 3" })), { step: { step: 1, of: 3, prs: [PR], cleared: true } }, "the step, as before");
  assert.equal(continuationOf(merged({ ...needsHuman, ...NO_STEP })), null, "no step, and no result to continue");
});

test("HEY-225: a queued continuation survives a replan and counts as work already merged", () => {
  const queued = queueOnChoice(queueOf(merged(NO_STEP)), { tickets: [{ key: "A11-761" } as never], choice: { model: "opus", effort: "high" }, now: 200, planFirst: null, keepExisting: true }).queue;
  const replanned = planDone(queued, "A11-761");
  assert.deepEqual(replanned.entries[0].continues, { prs: [PR], remains: "the settings page" });
  assert.equal(startedWorkOf(replanned.entries[0]), "pull requests already merged");
});

test("HEY-191: a merged run whose words name the step that remains continues from the step before it", () => {
  const entry = merged({ partial: "step 2 of 2 continues after this merges: the one-box smoke of the released revert" });
  assert.deepEqual(continuationOf(entry), { step: { step: 1, of: 2, prs: [PR] } });
  const words = "A11-761's partial pull requests merged: queue it to start what remains (step 2 of 2)";
  assert.equal(retryRefusal(entry), words);
  assert.equal(respondRefusal("A11-761", entry, []), words);
});

/** A pass of the repeating step 2 that ended with no pull request, saying `left` remains. */
const checkedPass = (left: string): Entry => merged({ partial: "pass 1 of step 2 (repeats)", pullStates: {}, outcome: { kind: "checked", reason: "x", finished: false, left } });

test("HEY-191: a pass's `left` that says its own step continues does not end the loop, and one that says the next step is next does", () => {
  assert.equal(loopDoneStep(checkedPass("step 2 of 4 continues")), null);
  assert.equal(loopDoneStep(checkedPass("step 3 of 4 is next"))?.step, 3);
});
