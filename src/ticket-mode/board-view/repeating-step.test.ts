/**
 * module: a plan step that repeats (HEY-140): `pass <N> of step <S> (repeats)`. A merged pass moves the plan nowhere and, while the run is live, asks no person: the board queues the next pass (HEY-301)
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { ticketWaits } from "../queue/queue-cap.ts";
import { declare, declaredByBlockerPull } from "../queue/queue-declarations.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { continuationOf, nextStepRuns } from "../queue/queue-next-step.ts";
import { stackedStepRuns } from "../queue/queue-stacked-step.ts";
import { currentStepOf } from "./plan-steps.ts";
import { afterPartialMerge } from "./plan-steps/after-merge.ts";
import { repeatingStepOf } from "./plan-steps/declaration.ts";
import { runStatus, workStatus } from "./pull-status-and-notes/status-and-holds.ts";
import { reasonOf } from "./run-reason.ts";

/** The step a person's Queue starts on `entry`, or null when it starts none: what {@link continuationOf} says when it names a step. */
const remainingStepRun = (entry: Parameters<typeof continuationOf>[0]) => {
  const next = continuationOf(entry);
  return next !== null && "step" in next ? next.step : null;
};


const URL = "https://github.com/a11ign/a/pull/8";
const PULL = { repo: "a", url: URL };
const TWO_STEPS_MERGED = [{ step: 1, of: 4, prs: [] }, { step: 2, of: 4, prs: [] }];
const passWords = (pass: number): string => `pass ${pass} of step 3 (repeats): the loop keeps fixing and measuring`;
const ONE_PASS = passWords(1);

/** The finished run of HEY-1 whose one pull request merged, declaring `partial` after steps 1 and 2, with `over` on top. */
const mergedRun = (partial: string, over: Record<string, unknown> = {}): Entry => ({
  ticket: { key: "HEY-1", branch: "admin/hey-1" }, repos: ["a"], plannedRepo: "a", model: "opus", effort: "high", phase: "finished", finishedAt: 0, trackerState: "started",
  outcome: { kind: "ready-pr", prs: [PULL] }, pullStates: { [URL]: "merged" }, declared: { kind: "partial", remains: partial, urls: [URL] }, partial, steps: TWO_STEPS_MERGED, ...over,
}) as unknown as Entry;

const queueOf = (entry: Entry): Queue => ({ entries: [entry], max: 3, paused: false, runLog: {} }) as unknown as Queue;

test("HEY-140: a repeating step is read from `pass <N> of step <S> (repeats)`, in any case and anywhere in the words, and only with its marker", () => {
  assert.deepEqual(repeatingStepOf("pass 4 of step 3 (repeats)"), { pass: 4, step: 3 });
  assert.deepEqual(repeatingStepOf("The loop: PASS 12 OF STEP 2 (Repeats), more to come"), { pass: 12, step: 2 });
  for (const text of ["pass 4 of step 3", "pass 3 of the development loop (open-ended)", "step 3 of 5", "step 3 (repeats)", ""]) assert.equal(repeatingStepOf(text), null, text);
});

test("HEY-140: every merged pass is `repeats`, never a stall and never the next step", () => {
  for (const pass of [1, 2]) assert.deepEqual(afterPartialMerge(passWords(pass), TWO_STEPS_MERGED), { repeats: { pass, step: 3 } });
  assert.deepEqual(afterPartialMerge(passWords(1), [], 0), { repeats: { pass: 1, step: 3 } }, "whatever the record and the plan hold");
});

test("HEY-140: a run on a repeating step is on that step, with a record of the steps before it or none", () => {
  assert.equal(currentStepOf({ partial: passWords(4), steps: TWO_STEPS_MERGED }), 3);
  assert.equal(currentStepOf({ partial: passWords(4), stepPaths: { "1": ["a:src/"] } }), 3);
});

/** Asserts that the merged pass `pass` of step 3 queues no numbered step, reads Waiting, on its card too, with its line. */
function assertPassAsksNobody(pass: number): void {
  const entry = mergedRun(passWords(pass));
  const queue = queueOf(entry);
  assert.deepEqual(nextStepRuns(queue), [], `pass ${pass}`);
  assert.equal(remainingStepRun(entry), null, "the repeating step is not skipped over to the one after it");
  assert.equal(workStatus(entry), "waiting");
  assert.equal(runStatus(entry, [entry]), "waiting", "the status a `needs-you` card is made from");
  assert.equal(reasonOf(entry).line, `step 3 repeats: pass ${pass} merged; the board queues the next pass`);
}

test("HEY-140: successive merged passes queue no numbered step, by the board or by a person's queue, and ask no person", () => {
  for (const pass of [1, 2]) assertPassAsksNobody(pass);
});

test("HEY-140: a live run between passes waits, whichever pull request outcome it ended its round on, and before its merged bodies are read", () => {
  for (const kind of ["ready-pr", "draft-pr"]) assert.equal(workStatus(mergedRun(ONE_PASS, { outcome: { kind, prs: [PULL] } })), "waiting", kind);
  assert.equal(workStatus(mergedRun(ONE_PASS, { outcome: { kind: "reviewed", prs: [PULL] } })), "waiting");
  assert.equal(workStatus(mergedRun(ONE_PASS, { declared: undefined })), "waiting");
});

test("HEY-140: a run on a repeating step whose worker handed it back, or that is parked, still needs a person", () => {
  const ended = [
    { outcome: { kind: "needs-human", reason: "a key is missing", escalation: "access" }, review: [PULL] },
    { outcome: { kind: "no-outcome" }, review: [PULL] },
    { handedBack: "the board gave up on the red check" },
    { workspace: "w1" },
  ];
  for (const over of ended) assert.equal(workStatus(mergedRun(ONE_PASS, over)), "needs-you", JSON.stringify(over));
  assert.equal(workStatus(mergedRun(ONE_PASS, { trackerState: "canceled" })), "cancelled", "the tracker's word wins");
});

test("HEY-140: once the loop's last pass names the next step, that step is queued", () => {
  const [next] = nextStepRuns(queueOf(mergedRun("step 3 of 4: the docs remain")));
  assert.deepEqual([next.step.step, next.step.of], [3, 4], "step 3 finished, so step 4 is queued");
});

test("HEY-184: an open green pass queues no step above it, and a numbered step's does not either: the board stacks no step on an open pull request", () => {
  const open = { pullStates: { [URL]: "open" }, pullHeads: { [URL]: { head: "abc1234", red: [], pending: [] } } };
  const stackedOpen = queueOf(mergedRun("step 3 of 4", open));
  assert.deepEqual(stackedStepRuns(stackedOpen), [], "a numbered step is no longer stacked on (HEY-184)");
  const stackedPass = queueOf(mergedRun(ONE_PASS, open));
  assert.deepEqual(stackedStepRuns(stackedPass), []);
  const documentationQueue = queueOf(mergedRun("step 3 of 4: the docs remain"));
  assert.deepEqual(nextStepRuns(documentationQueue).map(({ step }) => step.step), [3], "the control: the step is queued once its pass merged");
});

test("HEY-140: a run between passes that was once marked as waiting on a ticket waits for no ticket: its pull requests merged, so no round is owed", () => {
  const waitingOnTicket = { key: "HEY-2", reason: "its check is red", since: 0 };
  const entry = mergedRun(passWords(2), { waitingOnTicket });
  assert.deepEqual(ticketWaits(queueOf(entry)), []);
  assert.equal(reasonOf(entry).line, "step 3 repeats: pass 2 merged; the board queues the next pass");
  const waitingQueue = queueOf(mergedRun(passWords(2), { waitingOnTicket, pullStates: { [URL]: "open" } }));
  assert.deepEqual(ticketWaits(waitingQueue).map(({ on }) => on), ["HEY-2"], "the control: with its pull request open, it waits");
});

const passBody = (pass: number) => ({ kind: "partial", remains: passWords(pass) }) as const;
const SECOND_URL = "https://github.com/a11ign/a/pull/9";

test("HEY-140: several merged pull requests of a repeating step leave the ticket open, though its outcome said nothing of it, and one that closes it wins", () => {
  const read = [{ url: URL, declaration: passBody(1) }, { url: SECOND_URL, declaration: passBody(2) }];
  assert.deepEqual(declare(read, 2), { kind: "partial", remains: passWords(2), urls: [URL, SECOND_URL] });
  assert.equal(declare([read[0], { url: SECOND_URL, declaration: { kind: "closes" } }], 2).kind, "closes", "the loop's last pull request says Closes");
});

test("HEY-140: a blocker's pass among several pull requests holds as partial", () => {
  const body = `Refs HEY-1\n\nPartial: ${passWords(1)}\n`;
  assert.deepEqual(declaredByBlockerPull(body, "HEY-1", { pullCount: 2, keywords: { closing: "Closes", nonClosing: "Refs" } }), { kind: "partial", remains: passWords(1) });
});
