import assert from "node:assert/strict";
import { test } from "node:test";

import { partialStepOf, partOfStepOf, remainingRangeOf, repeatingStepOf,stepNamed } from "./declaration.ts";

const body = (line: string) => `Refs A11-160\n\n## What changed\n\n- the reviewer's calls move\n\n${line}\n\nOutside-Region: README.md — docs\n`;

test("A11-168: a declaration names a step as `step <N> of <M>`, in any case, wherever the words are, and the first one counts", () => {
  assert.deepEqual(stepNamed("step 1 of 9 of the plan. Steps 2 to 9 remain."), { step: 1, of: 9 });
  assert.deepEqual(stepNamed("The rest: STEP 3 OF 4, then the docs"), { step: 3, of: 4 });
  assert.deepEqual(stepNamed("step 2 of 5 (step 3 of 5 next)"), { step: 2, of: 5 }, "the first match");
});

test("A11-168: a declaration with no step, or an impossible one, names none", () => {
  for (const text of ["the settings page", "", "steps 1 to 3 remain", "step one of nine", "step 0 of 3", "step 4 of 3", "substep 1 of 3 only"]) assert.equal(stepNamed(text), null, text);
});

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

test("HEY-140: a repeating step is read from `pass <N> of step <S> (repeats)`, in any case and anywhere in the words, and only with its marker", () => {
  assert.deepEqual(repeatingStepOf("pass 4 of step 3 (repeats)"), { pass: 4, step: 3 });
  assert.deepEqual(repeatingStepOf("The loop: PASS 12 OF STEP 2 (Repeats), more to come"), { pass: 12, step: 2 });
  for (const text of ["pass 4 of step 3", "pass 3 of the development loop (open-ended)", "step 3 of 5", "step 3 (repeats)", ""]) assert.equal(repeatingStepOf(text), null, text);
});
