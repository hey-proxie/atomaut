/**
 * no-token: none -- pure: the queue and its runs are given here, and nothing is read
 * module: a plan step that repeats (HEY-140): `pass <N> of step <S> (repeats)`. A merged pass queues nothing, moves the plan nowhere and, while the run is live, asks no person
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { attentionItems } from "../../mcp/needs-attention.ts";
import { nextStepRuns, remainingStepRun } from "../queue/queue-next-step.ts";
import { stackedStepRuns } from "../queue/queue-stacked-step.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { afterPartialMerge, currentStepOf, repeatingStepOf } from "./plan-steps.ts";
import { workStatus } from "./pull-status-and-notes.ts";
import { reasonOf } from "./run-reason.ts";

const URL = "https://github.com/a11ign/a/pull/8";
const PULL = { repo: "a", url: URL };
const TWO_STEPS_MERGED = [{ step: 1, of: 4, prs: [] }, { step: 2, of: 4, prs: [] }];
const passWords = (pass: number): string => `pass ${pass} of step 3 (repeats): the loop keeps fixing and measuring`;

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

/** Asserts that the merged pass `pass` of step 3 queues nothing, reads Waiting with its line, and is in no item of `needs_attention`. */
function assertPassAsksNobody(pass: number): void {
  const entry = mergedRun(passWords(pass));
  const queue = queueOf(entry);
  assert.deepEqual(nextStepRuns(queue), [], `pass ${pass}`);
  assert.equal(remainingStepRun(entry), null, "the repeating step is not skipped over to the one after it");
  assert.equal(workStatus(entry), "waiting");
  assert.deepEqual(attentionItems({ asks: [], queue, health: null }, 0), []);
  assert.equal(reasonOf(entry).line, `step 3 repeats: pass ${pass} merged; nothing queued, and the plan stays on step 3`);
}

test("HEY-140: successive merged passes queue nothing, by the board or by a person's queue, and ask no person", () => {
  for (const pass of [1, 2]) assertPassAsksNobody(pass);
});

test("HEY-140: a live run between passes waits, whichever pull request outcome it ended its round on, and before its merged bodies are read", () => {
  for (const kind of ["ready-pr", "draft-pr"]) assert.equal(workStatus(mergedRun(passWords(1), { outcome: { kind, prs: [PULL] } })), "waiting", kind);
  assert.equal(workStatus(mergedRun(passWords(1), { outcome: { kind: "reviewed", prs: [PULL] } })), "waiting");
  assert.equal(workStatus(mergedRun(passWords(1), { declared: undefined })), "waiting");
});

test("HEY-140: a run on a repeating step whose worker handed it back, or that is parked, still needs a person", () => {
  const ended = [
    { outcome: { kind: "needs-human", reason: "a key is missing", escalation: "access" }, review: [PULL] },
    { outcome: { kind: "no-outcome" }, review: [PULL] },
    { handedBack: "the board gave up on the red check" },
    { workspace: "w1" },
  ];
  for (const over of ended) assert.equal(workStatus(mergedRun(passWords(1), over)), "needs-you", JSON.stringify(over));
  assert.equal(workStatus(mergedRun(passWords(1), { trackerState: "canceled" })), "cancelled", "the tracker's word wins");
});

test("HEY-140: once the loop's last pass names the next step, that step is queued", () => {
  const [next] = nextStepRuns(queueOf(mergedRun("step 3 of 4: the docs remain")));
  assert.deepEqual([next.step.step, next.step.of], [3, 4], "step 3 finished, so step 4 is queued");
});

test("HEY-140: an open green pass stacks no step above it, as a numbered step's would", () => {
  const open = { pullStates: { [URL]: "open" }, pullHeads: { [URL]: { head: "abc1234", red: [], pending: [] } } };
  assert.deepEqual(stackedStepRuns(queueOf(mergedRun("step 3 of 4", open))).map(({ step }) => step.step), [3], "the control: a numbered step is stacked on");
  assert.deepEqual(stackedStepRuns(queueOf(mergedRun(passWords(1), open))), []);
});
