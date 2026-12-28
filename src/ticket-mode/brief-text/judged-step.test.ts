/** @file The step a pull request is judged against (HEY-323), one case for each way its lines and the run's record can read. */

import assert from "node:assert/strict";
import { test } from "node:test";

import { judgedStepOf } from "./judged-step.ts";

const URL = "https://github.com/o/r/pull/9";
const pull = (step: number) => `https://github.com/o/r/pull/${step}`;
const merged = (...steps: number[]) => steps.map((step) => ({ step, of: 4, prs: [pull(step)] }));
const delivered = (...steps: number[]) => steps.map((step) => ({ step, prs: [pull(step)] }));
const partial = (step: number) => `Refs X-1\n\nPartial: step ${step} of 4\n`;
const partOf = (step: number, finished: number) => `${partial(finished)}Part-of: step ${step} of 4\n`;

test("HEY-323: a body with no Partial: line finishes its ticket, whatever its Part-of: line says", () => {
  assert.equal(judgedStepOf("Closes X-1\n\nPart-of: step 4 of 4\n", merged(3), URL), null);
});

test("HEY-323: a Part-of: step that is not merged is judged, as a part", () => {
  assert.deepEqual(judgedStepOf(partOf(4, 3), [], URL), { step: 4, of: 4, part: true });
  assert.deepEqual(judgedStepOf(partOf(2, 1), merged(1), URL), { step: 2, of: 4, part: true, merged: delivered(1) });
  assert.deepEqual(judgedStepOf("**Partial:** step 3 of 4\n- **Part-of:** step 4 of 4", [], URL), { step: 4, of: 4, part: true }, "read as Partial: is");
});

test("HEY-323: a Part-of: step the record shows as merged is not owed: the step after the last merged one is judged", () => {
  assert.deepEqual(judgedStepOf(partOf(3, 2), merged(1, 2, 3), URL), { step: 4, of: 4, part: true, merged: delivered(1, 2, 3) });
});

test("HEY-323: a lone Partial: step that is not merged is judged as it was", () => {
  assert.deepEqual(judgedStepOf(partial(3), [], URL), { step: 3, of: 4 });
  assert.deepEqual(judgedStepOf(partial(3), merged(1, 2), URL), { step: 3, of: 4, merged: delivered(1, 2) });
});

test("HEY-323: a lone Partial: step that is merged judges the step after the last merged one", () => {
  assert.deepEqual(judgedStepOf(partial(3), merged(1, 2, 3), URL), { step: 4, of: 4, part: true, merged: delivered(1, 2, 3) });
});

test("HEY-323: a part of step 1 writes step 0, and its Part-of: line names the step", () => {
  assert.deepEqual(judgedStepOf(partOf(1, 0), [], URL), { step: 1, of: 4, part: true });
});

test("HEY-323: a Partial: line naming no step, with no valid Part-of:, names none", () => {
  for (const extra of ["", "Part-of: step 5 of 4", "Part-of: the last step"]) {
    assert.equal(judgedStepOf(`Partial: the settings page\n${extra}`, merged(1), URL), null, extra);
  }
  assert.deepEqual(judgedStepOf(`${partial(2)}Part-of: step 5 of 4`, [], URL), { step: 2, of: 4 }, "an impossible Part-of: is read as absent");
});

test("HEY-323: an open record and this pull request's own record are not merged steps", () => {
  assert.deepEqual(judgedStepOf(partial(3), [{ step: 3, of: 4, prs: [pull(3)], open: true }], URL), { step: 3, of: 4 });
  assert.deepEqual(judgedStepOf(partial(3), [{ step: 3, of: 4, prs: [URL] }], URL), { step: 3, of: 4 });
});

test("HEY-323: with every step merged the line's own step is kept, never one past the plan", () => {
  assert.deepEqual(judgedStepOf(partial(3), merged(1, 2, 3, 4), URL), { step: 3, of: 4, merged: delivered(1, 2, 3, 4) });
});

test("HEY-323: a step the board only counted, since no Partial: line named it, is not a merged step", () => {
  assert.deepEqual(judgedStepOf(partial(1), [{ step: 1, of: 4, prs: [pull(1)], counted: true }], URL), { step: 1, of: 4 });
});
