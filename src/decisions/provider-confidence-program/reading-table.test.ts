import assert from "node:assert/strict";
import { test } from "node:test";

import { decision, given, readingOf, refused, underFloor } from "./decision-lines.test.support.ts";
import { formatConfidenceReading } from "./reading-table.ts";


test("the table has one row per question with the floor in it, and a share that is a percentage", () => {
  const tableReading = readingOf([
    decision("model-routing", { score: underFloor(0.61), subsystems: given("no", 0.9) }),
    decision("model-routing", { score: given(3, 0.9), subsystems: refused() }),
  ]);
  const text = formatConfidenceReading(tableReading);
  const score = text.split("\n").find((line) => /^model-routing\s+score\s/.test(line));
  const subsystems = text.split("\n").find((line) => /^model-routing\s+subsystems\s/.test(line));
  assert.match(score ?? "", /^model-routing\s+score\s+2\s+1\s+50%\s+0\s+2\s+0\.76\s+0\.76\s+0\.7$/);
  assert.match(subsystems ?? "", /^model-routing\s+subsystems\s+2\s+0\s+0%\s+1\s+1\s+0\.90\s+0\.90\s+not known$/);
  assert.match(text, /2 decisions asked in the window\./);
});
