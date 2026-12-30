import assert from "node:assert/strict";
import { test } from "node:test";

import { currentStepOf, currentStepPaths } from "../board-view/steps/plan-steps.ts";
import { afterPartialMerge } from "../board-view/steps/plan-steps/after-merge.ts";
import { partialStepOf, stepNamed } from "../board-view/steps/plan-steps/declaration.ts";

test("A11-175: a run's current step is the step its partial names, else the one after the last merged, else step 1 of a plan whose sections list paths, else none", () => {
  const merged = [{ step: 1, of: 9, prs: [] }, { step: 2, of: 9, prs: [] }];
  const stepPaths = { "3": ["atomaut:src/c/"], "4": ["atomaut:src/d/"] };
  assert.equal(currentStepOf({ partial: "step 3 of 9: reviews", steps: merged }), 3, "a finished run whose partial pull request is open");
  assert.equal(currentStepOf({ partial: "step 5 of 9", steps: merged }), 5, "the declaration is what the run finished");
  assert.equal(currentStepOf({ steps: merged }), 3, "a run queued or running for the next step");
  assert.equal(currentStepOf({ partial: "the identity work", steps: merged }), 3, "a declaration that names no step is the run's step by the record");
  assert.equal(currentStepOf({ stepPaths }), 1, "no step merged or declared, in a plan whose sections list paths");
  assert.equal(currentStepOf({}), null, "a run that is no step of a plan");
  assert.equal(currentStepOf({ partial: "the settings page" }), null);
  assert.equal(currentStepOf({ stepPaths: {} }), null);
  assert.deepEqual([currentStepPaths({ partial: "step 3 of 9", stepPaths }), currentStepPaths({ steps: merged, stepPaths })], [["atomaut:src/c/"], ["atomaut:src/c/"]]);
  assert.equal(currentStepPaths({ partial: "step 5 of 9", stepPaths }), null, "a step whose section lists no paths has none");
  assert.equal(currentStepPaths({ steps: merged }), null, "a run with no recorded step paths has none");
  assert.equal(currentStepPaths({ partial: "step 3 of 9", stepPaths: { "3": [] } }), null, "and an empty list is none");
});

/** The words a11ign/screenreader-worker #140 merged with (A11-707): they name the step that remains. */
const PR_140_WORDS = "step 2 of 2 continues after this merges: the one-box smoke of the released revert";

test("HEY-191: a step said to be still to come leaves the step before it as the one finished", () => {
  for (const words of [PR_140_WORDS, "step 2 of 2 continue", "step 2 of 2 remains", "step 2 of 2 remain", "Step 2 of 2 still remains", "step 2 of 2 still continues", "step 2 of 2 is left", "STEP 2 OF 2 IS NEXT"]) {
    assert.deepEqual(stepNamed(words), { step: 1, of: 2 }, words);
  }
  assert.deepEqual(afterPartialMerge("step 2 of 3 remains", []), { next: { step: 2, of: 3 } }, "step 2 is queued, not skipped");
  assert.deepEqual(afterPartialMerge("step 2 of 3 continues", [{ step: 1, of: 3 }]), { stalled: "Partial merged: step 2 of 3 continues. Step 1 is not after step 1: nothing was queued" }, "a step 2 run that did not finish its step queues nothing");
  assert.deepEqual(partialStepOf(`Partial: ${PR_140_WORDS}`), { step: 1, of: 2 }, "what the reviewer is told");
});

test("HEY-191: a run that says its own step is still to come, with the one before it recorded, is on the step it names", () => {
  const delivered = [{ step: 1, of: 3, prs: ["https://x/pull/1"] }];
  assert.equal(currentStepOf({ partial: "step 2 of 3 continues", steps: delivered }), 2);
  assert.equal(currentStepOf({ partial: "step 2 of 3 continues", steps: [{ step: 1, of: 3, prs: ["https://x/pull/1"], open: true }] }), 1, "a step only stacked on is not delivered");
  assert.equal(currentStepOf({ partial: "step 2 of 3 continues" }), 1, "no record: the step before is the run's own");
  assert.equal(currentStepOf({ partial: "step 1 of 3", steps: delivered }), 1, "words that name a finished step are read as before");
});
