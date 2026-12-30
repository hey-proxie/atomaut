import assert from "node:assert/strict";
import { test } from "node:test";

import { heldRemainder, OTHER_PR, PARTIAL, STEP_ONE_PR } from "../../../queue/steps/queue-held-remainder.test.support.ts";
import type { PlanStep } from "../plan-steps.types.ts";
import { passWords,TWO_STEPS_MERGED } from "../repeating-step.test.support.ts";
import { record, step } from "../step-parts.test.support.ts";
import { afterDeclaredMerge, afterMergeOf,afterPartialMerge, isStepMerging } from "./after-merge.ts";

const after = (partial: string, part: PlanStep | undefined, to: number) => afterDeclaredMerge({ partial, part }, record(to), 4);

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

test("HEY-106: a recorded step is the step merging when it is the step and is open or names a pull request that merged, and not otherwise", () => {
  const merged = ["https://x/pull/1"];
  assert.equal(isStepMerging({ step: 1, of: 2, open: true }, 1, merged), true, "open");
  assert.equal(isStepMerging({ step: 1, of: 2, prs: ["https://x/pull/1"] }, 1, merged), true, "a shared pull request");
  assert.equal(isStepMerging({ step: 1, of: 2, prs: ["https://x/pull/2"] }, 1, merged), false, "another pull request, not open: an earlier step");
  assert.equal(isStepMerging({ step: 2, of: 2, open: true }, 1, merged), false, "another step");
  assert.equal(isStepMerging({ step: 1, of: 2 }, 1, merged), false, "a record with no pull request");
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

test("HEY-140: every merged pass is `repeats`, never a stall and never the next step", () => {
  for (const pass of [1, 2]) assert.deepEqual(afterPartialMerge(passWords(pass), TWO_STEPS_MERGED), { repeats: { pass, step: 3 } });
  assert.deepEqual(afterPartialMerge(passWords(1), [], 0), { repeats: { pass: 1, step: 3 } }, "whatever the record and the plan hold");
});

test("HEY-353: a part of the step after the last recorded one is queued again", () => {
  assert.deepEqual(after("step 3 of 4", step(4), 3), { again: step(4) });
  assert.deepEqual(after("step 0 of 4", step(1), 0), { again: step(1) });
  assert.deepEqual(after("the docs are left", step(2), 1), { again: step(2) });
});

test("HEY-353: every other part is answered as if it named none", () => {
  const rows: readonly [string, PlanStep | undefined, number][] = [
    ["step 3 of 4", undefined, 3], ["step 3 of 4", step(3), 3], ["step 3 of 4", step(2), 3], ["step 3 of 5", step(5, 5), 3],
    ["step 4 of 4", step(4), 3], ["step 3 of 2", step(4), 3], ["step 3 of 4", step(4), 0], ["pass 1 of step 4 (repeats)", step(4), 3],
  ];
  for (const [partial, part, to] of rows) assert.deepEqual(after(partial, part, to), after(partial, undefined, to), `${partial}, part ${part?.step}, record ${to}`);
  assert.deepEqual(after("step 3 of 4", step(4), 0), { next: step(4) });
  assert.ok("stalled" in after("step 3 of 4", step(3), 3));
});

test("HEY-106: afterPartialMerge alone still reads a recorded step 1 as the card's stall `Step 1 is not after step 1`", () => {
  assert.deepEqual(afterPartialMerge(PARTIAL, [{ step: 1, of: 2 }]), { stalled: `Partial merged: ${PARTIAL}. Step 1 is not after step 1: nothing was queued` });
});

test("HEY-106: a record of step 1 for the pull request that merged is the step merging, whether it is open or only shares the pull request", () => {
  const next = { next: { step: 2, of: 2 } };
  assert.deepEqual(afterMergeOf(heldRemainder({ steps: [{ step: 1, of: 2, prs: [STEP_ONE_PR], open: true }] })), next, "open");
  assert.deepEqual(afterMergeOf(heldRemainder({ steps: [{ step: 1, of: 2, prs: [STEP_ONE_PR] }] })), next, "a shared pull request");
  assert.deepEqual(afterMergeOf(heldRemainder({ steps: [{ step: 1, of: 2, prs: [OTHER_PR], open: true }] })), next, "an open record of the step is the step merging, whichever pull request it names");
  assert.deepEqual(afterMergeOf(heldRemainder({ partial: "step 3 of 4", steps: [{ step: 2, of: 4, prs: [OTHER_PR], open: true }] })), { next: { step: 4, of: 4 } }, "an open step below the declared one does not hide it");
});
