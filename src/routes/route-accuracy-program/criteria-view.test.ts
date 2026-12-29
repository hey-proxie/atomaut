import assert from "node:assert/strict";
import { test } from "node:test";

import type { CriteriaExample } from "../route-accuracy.types.ts";
import { criteriaOf } from "./criteria-view.ts";

/**
 * The examples of one score level, as the criteria name them.
 * @param examples the examples of the level
 */
const level = (...examples: CriteriaExample[]) => ({ examples });

test("the criteria's view: sizes from the merged text, rows from every question's examples, and an example with no diff has no size but is still named", () => {
  const view = criteriaOf({
    score: [level({ row: "a11ign#4522", merged: "2 files, +3 -3" }), level({ row: "a11ign#4389", merged: "473 files, +6132 -9492" }), level({ row: "agent-org#564", merged: "1 file, +1 -0" })],
    others: [level({ row: "a11ign#3228", merged: "no diff of its own: the cause was read on the box" })],
  });
  assert.deepEqual(view.scoreExamples, [[{ files: 2, lines: 6 }], [{ files: 473, lines: 15_624 }], [{ files: 1, lines: 1 }]]);
  assert.deepEqual([...view.exampleRows].toSorted((a, b) => a - b), [3228, 4389, 4522]);
});

test("the real criteria give five levels of two examples each, and the held-out rows the row names", { skip: process.env.ATOMAUT_HOST ? false : "ATOMAUT_HOST is unset: engineer-route.ts cannot be imported" }, async () => {
  const route = await import("../../engineer-route/route-criteria.ts");
  const view = criteriaOf({ score: route.SCORE_LEVEL_DATA, others: [route.MECHANICAL_DATA.yes, route.MECHANICAL_DATA.no, route.SUBSYSTEMS_DATA.yes, route.SUBSYSTEMS_DATA.no, route.DEBUGGING_DATA.yes, route.DEBUGGING_DATA.no] });
  assert.equal(view.scoreExamples.length, 5);
  assert.ok(view.scoreExamples.every((examples) => examples.length === 2));
  for (const row of [4522, 4748, 4629, 4389, 3228]) assert.ok(view.exampleRows.has(row), `row ${row} is an example`);
  assert.deepEqual(view.scoreExamples[2], [{ files: 2, lines: 478 }, { files: 2, lines: 187 }]);
});
