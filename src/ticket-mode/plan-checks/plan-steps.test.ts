import assert from "node:assert/strict";
import { test } from "node:test";

import { currentStepOf, currentStepPaths } from "../board-view/plan-steps.ts";
import { afterPartialMerge, isStepMerging } from "../board-view/plan-steps/after-merge.ts";
import { stepQueuedLine, stepRunningLine } from "../board-view/plan-steps/card-lines.ts";
import { partialStepOf, partOfStepOf, remainingRangeOf, stepNamed } from "../board-view/plan-steps/declaration.ts";

test("A11-168: a declaration names a step as `step <N> of <M>`, in any case, wherever the words are, and the first one counts", () => {
  assert.deepEqual(stepNamed("step 1 of 9 of the plan. Steps 2 to 9 remain."), { step: 1, of: 9 });
  assert.deepEqual(stepNamed("The rest: STEP 3 OF 4, then the docs"), { step: 3, of: 4 });
  assert.deepEqual(stepNamed("step 2 of 5 (step 3 of 5 next)"), { step: 2, of: 5 }, "the first match");
});

test("A11-168: a declaration with no step, or an impossible one, names none", () => {
  for (const text of ["the settings page", "", "steps 1 to 3 remain", "step one of nine", "step 0 of 3", "step 4 of 3", "substep 1 of 3 only"]) assert.equal(stepNamed(text), null, text);
});

test("A11-168: a numbered step below the last, past every step already merged, queues the next step", () => {
  assert.deepEqual(afterPartialMerge("step 1 of 9 of the plan", []), { next: { step: 2, of: 9 } });
  assert.deepEqual(afterPartialMerge("step 3 of 4", [{ step: 1, of: 4 }, { step: 2, of: 4 }]), { next: { step: 4, of: 4 } });
});

test("A11-168: a declaration that names no step, names the last step, or is not past the last merged step queues nothing, and says why", () => {
  assert.deepEqual(afterPartialMerge("the settings page", []), { stalled: "Partial merged: the settings page. It names no step, so nothing was queued: queue it to start what remains" });
  assert.deepEqual(afterPartialMerge("step 9 of 9 the docs", [{ step: 8, of: 9 }]), { stalled: "Partial merged: step 9 of 9 the docs. It names step 9 of 9, the last, with Partial: the last step closes the ticket" });
  assert.deepEqual(afterPartialMerge("step 2 of 9", [{ step: 1, of: 9 }, { step: 2, of: 9 }]), { stalled: "Partial merged: step 2 of 9. Step 2 is not after step 2: nothing was queued" });
  assert.deepEqual(afterPartialMerge("step 1 of 9", [{ step: 4, of: 9 }]), { stalled: "Partial merged: step 1 of 9. Step 1 is not after step 4: nothing was queued" });
});

test("A11-168: the line names the last merged step and the next, queued until it runs", () => {
  assert.equal(stepQueuedLine([{ step: 1, of: 9 }]), "step 1 of 9 merged; step 2 queued");
  assert.equal(stepRunningLine([{ step: 1, of: 9 }, { step: 2, of: 9 }]), "step 2 of 9 merged; step 3 running");
  assert.equal(stepQueuedLine([]), null, "a run that is no later step says nothing");
});

test("A11-173: a declaration naming step N without of M, or no step at all, takes the plan's size from the record or the plan and queues the step after; a plan with no remaining step stops", () => {
  assert.deepEqual(afterPartialMerge("step 2 of the plan (identity). Steps 3 to 9 remain", [], 9), { next: { step: 3, of: 9, counted: true } }, "the first step the declaration names, counted against the plan's size");
  assert.deepEqual(afterPartialMerge("step 2 of the plan (identity). Steps 3 to 9 remain", [{ step: 1, of: 9 }]), { next: { step: 3, of: 9, counted: true } }, "the size is the record's when the record has one, with no plan read");
  assert.deepEqual(afterPartialMerge("the identity work", [{ step: 1, of: 9 }, { step: 2, of: 9 }], 9), { next: { step: 4, of: 9, counted: true } }, "no step named: the first the record does not show as merged finished");
  assert.deepEqual(afterPartialMerge("the identity work", [], 9), { next: { step: 2, of: 9, counted: true } }, "an empty record: step 1 finished");
  assert.deepEqual(afterPartialMerge("step 3 of 9", [], 4), { next: { step: 4, of: 9 } }, "a declaration that names step N of M is read as before, not counted, whatever the plan holds");
  assert.deepEqual(afterPartialMerge("the docs", [], 0), { stalled: "Partial merged: the docs. It names no step, and the plan has no numbered steps, so nothing was queued: close the ticket, and file what remains as its own ticket, starting from: \"the docs\"" }, "a plan with no numbered steps: the remainder is its own ticket, not a run of finished work again (A11-181)");
  assert.deepEqual(afterPartialMerge("the docs", []), { stalled: "Partial merged: the docs. It names no step, so nothing was queued: queue it to start what remains" }, "a plan not counted (yet) stops as before");
  assert.deepEqual(afterPartialMerge("the docs", [{ step: 8, of: 9 }], 9), { stalled: "Partial merged: the docs. The board counted it as step 9 of 9, the last, with Partial: the last step closes the ticket" }, "the step counted is the plan's last");
  assert.deepEqual(afterPartialMerge("step 9 of the plan", [], 9), { stalled: "Partial merged: step 9 of the plan. The board counted it as step 9 of 9, the last, with Partial: the last step closes the ticket" });
  assert.deepEqual(afterPartialMerge("step 12 of the plan", [], 9), { stalled: "Partial merged: step 12 of the plan. It names step 12, past the plan's last step, 9: nothing was queued" });
  assert.deepEqual(afterPartialMerge("step 2 and the docs remain", [], 9), { next: { step: 2, of: 9, counted: true } }, "a bare `step 2` is not read as the step finished: it may as well be the step that remains");
  assert.deepEqual(afterPartialMerge("step 3 of 2: a typo", [], 5), { stalled: "Partial merged: step 3 of 2: a typo. It names no step, so nothing was queued: queue it to start what remains" }, "an impossible step goes to a person, however large the plan is");
  assert.deepEqual(afterPartialMerge("step 2 of the plan", [{ step: 4, of: 9 }]), { stalled: "Partial merged: step 2 of the plan. Step 2 is not after step 4: nothing was queued" }, "a step not past the last recorded one never goes backwards");
});

test("A11-173: a step the board counted says so in the queued and running lines, and a step the declaration named does not", () => {
  assert.equal(stepQueuedLine([{ step: 2, of: 9, counted: true }]), "step 2 of 9 merged (counted by the board: the Partial line named no step); step 3 queued");
  assert.equal(stepRunningLine([{ step: 2, of: 9, counted: true }]), "step 2 of 9 merged (counted by the board: the Partial line named no step); step 3 running");
  assert.equal(stepQueuedLine([{ step: 2, of: 9 }]), "step 2 of 9 merged; step 3 queued");
});

const body = (line: string) => `Refs A11-160\n\n## What changed\n\n- the reviewer's calls move\n\n${line}\n\nOutside-Region: README.md — docs\n`;
test("A11-175: partialStepOf reads the step from the body's Partial: line, in any case and under any markdown decoration, and nothing from a body without one", () => {
  assert.deepEqual(partialStepOf(body("Partial: step 3 of 9: reviews, checks and the verdict door. Steps 4 to 9 remain.")), { step: 3, of: 9 });
  assert.deepEqual(partialStepOf(body("**Partial:** step 3 of 9 - the rest")), { step: 3, of: 9 });
  assert.deepEqual(partialStepOf(body("- Partial: Step 2 Of 5")), { step: 2, of: 5 });
  assert.deepEqual(partialStepOf(body("__Partial:__ step 1 of 2")), { step: 1, of: 2 });
  assert.equal(partialStepOf(body("> Partial: step 1 of 2")), null, "the line pr:open reads: a quoted one is a quotation, not a declaration");
  assert.equal(partialStepOf(body("partial: step 1 of 2")), null, "and it is spelled Partial:");
  assert.deepEqual(partialStepOf("Partial: step 3 of 9\r\nCloses nothing"), { step: 3, of: 9 }, "a line ends at a line break of either kind");
  assert.equal(partialStepOf(body("Partial: the settings page")), null, "a Partial: line that names no step names none");
  assert.equal(partialStepOf(body("Partial: step 12 of 9")), null, "nor an impossible one");
  assert.equal(partialStepOf("Closes A11-160\n\nThis completes the plan: step 9 of 9 is done."), null, "a body with no Partial: line finishes its ticket, and no step is named in prose");
  assert.equal(partialStepOf("It is not Partial: nothing here\nstep 3 of 9 is on the next line"), null, "the step must be on the Partial: line itself");
  assert.equal(partialStepOf(""), null);
});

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

test("HEY-106: a recorded step is the step merging when it is the step and is open or names a pull request that merged, and not otherwise", () => {
  const merged = ["https://x/pull/1"];
  assert.equal(isStepMerging({ step: 1, of: 2, open: true }, 1, merged), true, "open");
  assert.equal(isStepMerging({ step: 1, of: 2, prs: ["https://x/pull/1"] }, 1, merged), true, "a shared pull request");
  assert.equal(isStepMerging({ step: 1, of: 2, prs: ["https://x/pull/2"] }, 1, merged), false, "another pull request, not open: an earlier step");
  assert.equal(isStepMerging({ step: 2, of: 2, open: true }, 1, merged), false, "another step");
  assert.equal(isStepMerging({ step: 1, of: 2 }, 1, merged), false, "a record with no pull request");
});

test("HEY-225: a declaration names the steps that remain as a range, in any of its wordings, and an impossible range names none", () => {
  assert.deepEqual(remainingRangeOf("steps 3-5 remain"), { from: 3, to: 5, of: null });
  assert.deepEqual(remainingRangeOf("Steps 3–5 of 7 remain"), { from: 3, to: 5, of: 7 });
  assert.deepEqual(remainingRangeOf("STEPS 2 to 4 left"), { from: 2, to: 4, of: null });
  assert.deepEqual(remainingRangeOf("steps 3 through 5 left"), { from: 3, to: 5, of: null });
  assert.equal(remainingRangeOf("steps 1-5"), null, "it starts before step 2: no step finished before it");
  assert.equal(remainingRangeOf("steps 5-3"), null, "it ends before it starts");
  assert.equal(remainingRangeOf("steps 3-5 of 4"), null, "it ends past its plan");
  assert.equal(remainingRangeOf("step 3 remains"), null);
  assert.deepEqual(remainingRangeOf("Remaining: steps 3-5"), { from: 3, to: 5, of: null });
  assert.equal(remainingRangeOf("steps 2-3 of 6 merged"), null, "steps said done are not steps that remain");
  assert.deepEqual(remainingRangeOf("steps 2-3 of 6 merged; steps 4-6 remain"), { from: 4, to: 6, of: null }, "the range the word remain follows");
});

test("HEY-225: a range of remaining steps moves the plan past the step before it, uncounted, and the words that name a step still win", () => {
  assert.deepEqual(afterPartialMerge("steps 3-5 remain", [{ step: 1, of: 5 }]), { next: { step: 3, of: 5 } }, "step 2 finished, and it is not counted: the words named it");
  assert.deepEqual(afterPartialMerge("steps 3-5 remain", []), { next: { step: 3, of: 5 } }, "no record needed");
  assert.deepEqual(afterPartialMerge("steps 3-4 remain", [{ step: 1, of: 6 }]), { next: { step: 3, of: 6 } }, "the record's plan size wins over the end of the range");
  assert.deepEqual(afterPartialMerge("step 2 of 5 done; steps 3-5 remain", [{ step: 1, of: 5 }]), { next: { step: 3, of: 5 } });
  assert.deepEqual(afterPartialMerge("step 2 of 6; steps 3-5 remain", []), { next: { step: 3, of: 6 } }, "the named step's plan size wins");
  assert.deepEqual(afterPartialMerge("steps 3-5 remain", [{ step: 2, of: 5 }]), { stalled: "Partial merged: steps 3-5 remain. Step 2 is not after step 2: nothing was queued" }, "a step not past the record still stalls");
  assert.deepEqual(afterPartialMerge("step 2 of the plan; steps 4-5 remain", [{ step: 1, of: 5 }]), { next: { step: 3, of: 5, counted: true } }, "a bare step number is still counted, and the plan is as the record gives it");
  assert.deepEqual(afterPartialMerge("step 2 of the plan; steps 3 to 9 remain", [], 7), { next: { step: 3, of: 7, counted: true } }, "a range does not size a plan whose declaration names its step itself");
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

test("HEY-191: words that do not touch the step, or that would leave no step finished, keep the number as written", () => {
  assert.deepEqual(stepNamed("step 2 of 3: the docs remain"), { step: 2, of: 3 });
  assert.deepEqual(stepNamed("step 2 of 3; remains: the docs"), { step: 2, of: 3 });
  assert.deepEqual(stepNamed("step 2 of 3 is leftover work"), { step: 2, of: 3 });
  assert.deepEqual(stepNamed("step 1 of 2 remains"), { step: 1, of: 2 });
  assert.deepEqual(stepNamed("step 9 of 9 the docs"), { step: 9, of: 9 });
  assert.deepEqual(stepNamed("step 1 of 2; step 2 of 2 continues after this merges"), { step: 1, of: 2 }, "only the first is judged");
  assert.equal(stepNamed("step 3 of 2 remains"), null, "an impossible step stays impossible");
  assert.deepEqual(partOfStepOf("Part-of: step 2 of 3 continues"), { step: 2, of: 3 }, "a Part-of line names the step being worked on");
});

test("HEY-191: a run that says its own step is still to come, with the one before it recorded, is on the step it names", () => {
  const delivered = [{ step: 1, of: 3, prs: ["https://x/pull/1"] }];
  assert.equal(currentStepOf({ partial: "step 2 of 3 continues", steps: delivered }), 2);
  assert.equal(currentStepOf({ partial: "step 2 of 3 continues", steps: [{ step: 1, of: 3, prs: ["https://x/pull/1"], open: true }] }), 1, "a step only stacked on is not delivered");
  assert.equal(currentStepOf({ partial: "step 2 of 3 continues" }), 1, "no record: the step before is the run's own");
  assert.equal(currentStepOf({ partial: "step 1 of 3", steps: delivered }), 1, "words that name a finished step are read as before");
});
