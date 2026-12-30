/** HEY-530: which words of an outcome finish a step the merged body calls a part. */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { PullDeclared } from "../../board-view/pull-requests/pull-declared.types.ts";
import type { Entry } from "../queue-entries-and-outcomes.ts";
import { finishedByOutcome } from "./queue-part-finished.ts";

const PART: PullDeclared = { kind: "partial", remains: "step 2 of 4", partOf: { step: 3, of: 4 }, urls: ["u"] };
const FINISHED = { kind: "partial", remains: "step 3 of 4 finished: the run's outcome says so", urls: ["u"] };
const checked = (left?: string, who?: string) => ({ outcome: { kind: "checked", reason: "r", finished: false, left, who } }) as unknown as Entry;
const declaredFor = (entry: Entry, declared: PullDeclared = PART) => finishedByOutcome(declared, entry).declared;

test("HEY-530: a `partial` that names the step finishes it", () => {
  assert.deepEqual(declaredFor({ partial: "step 3 of 4" } as Entry), FINISHED);
  assert.deepEqual(declaredFor({ partial: "step 4 of 4 is next" } as Entry), FINISHED);
});

test("HEY-530: a `partial` that names another step, or none, changes nothing", () => {
  for (const partial of ["step 2 of 4", "step 3 of 4 continues", "step 3 of 5", "the docs remain"]) assert.equal(declaredFor({ partial } as Entry), PART, partial);
});

test("HEY-530: a `checked` outcome's words that say the step is finished, or name the next as still to do", () => {
  for (const words of ["step 3 is built", "Step 3 of 4 is done.", "step 3 has been finished", "**step 3** merged", "step 3 of 4 complete", "the board: queue step 4 of 4", "step 2 merged; step 4 of 4"]) {
    assert.deepEqual(declaredFor(checked(words)), FINISHED, words);
  }
  assert.deepEqual(declaredFor(checked("Nothing names one here.", "the board: queue step 4 of 4")), FINISHED, "`who` is read where `left` names no step");
});

test("HEY-530: a `checked` outcome's words that leave the step to do, or name no or another step, change nothing", () => {
  for (const words of ["step 3 of 4 remains", "step 3's check, then step 4 of 4", "a part of step 3 is merged", "once step 3 is merged, step 4 of 4", "is step 3 done?", "step 4", "step 2 of 4", "step 4 of 5", "the docs"]) {
    assert.equal(declaredFor(checked(words)), PART, words);
  }
  assert.equal(declaredFor(checked("step 3 of 4 remains", "queue step 4 of 4")), PART, "`left` decides over `who`");
});

test("HEY-530: the last step, a body that is no part, and a finished ticket's check change nothing", () => {
  const last: PullDeclared = { ...PART, partOf: { step: 4, of: 4 } } as PullDeclared;
  assert.equal(declaredFor({ partial: "step 4 of 4" } as Entry, last), last);
  const whole: PullDeclared = { kind: "partial", remains: "step 2 of 4", urls: ["u"] };
  assert.equal(declaredFor({ partial: "step 3 of 4" } as Entry, whole), whole);
  assert.equal(declaredFor({ outcome: { kind: "checked", finished: true, left: "step 3 is done" } } as unknown as Entry), PART);
});
