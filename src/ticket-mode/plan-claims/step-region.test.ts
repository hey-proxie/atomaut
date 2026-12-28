/** HEY-527: a plan step's pull request is checked against that step's paths, any other against the whole Region. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { testEach } from "../../lib/test-each.ts";
import { declaredRegionFiles } from "../../specs/region-paths.ts";
import { stepRegionOf } from "./step-region.ts";
import type { StepPaths, WholeCase } from "./step-region.types.ts";

const WHOLE = "## Region\n\n- `src/`\n";
const STEPS: StepPaths = { "1": ["app:src/one.ts"], "2": ["app:src/two.ts", "app:docs/two words.md"] };
const read = (body: string, stepPaths: StepPaths | undefined = STEPS) => stepRegionOf(body, WHOLE, stepPaths);

test("a body that says Partial: step 2 of 3 is read against step 2's paths alone", () => {
  const { regionText, step } = read("Partial: step 2 of 3");
  assert.equal(step, 2);
  assert.deepEqual(declaredRegionFiles(regionText, { rootFiles: new Set() }), ["app:src/two.ts", "app:docs/two words.md"]);
});

test("a Part-of: line names the step over the Partial: line's finished one", () => {
  assert.equal(read("Partial: step 1 of 3\nPart-of: step 2 of 3").step, 2);
});

testEach<WholeCase>("the whole Region stands", [
  { name: "no Partial: line", body: "Closes HEY-1" },
  { name: "a Part-of: line with no Partial: line", body: "Part-of: step 2 of 3" },
  { name: "a Partial: line that names no step", body: "Partial: the docs" },
  { name: "a repeating pass", body: "Partial: pass 2 of step 2 (repeats)" },
  { name: "a plan with no step sections", body: "Partial: step 2 of 3", stepPaths: {} },
  { name: "a step whose section lists no paths", body: "Partial: step 3 of 3" },
], ({ body, stepPaths = STEPS }) => {
  assert.deepEqual(read(body, stepPaths), { regionText: WHOLE, step: null });
});

test("a ticket that states no step paths keeps its whole Region", () => {
  assert.deepEqual(stepRegionOf("Partial: step 2 of 3", WHOLE), { regionText: WHOLE, step: null });
});
