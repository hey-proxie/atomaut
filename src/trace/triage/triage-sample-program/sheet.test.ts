/** The prompt a model is shown. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { DEFINITIONS,SHEET } from "../triage-sample.test.support.ts";
import { renderPrompt } from "./sheet.ts";

test("the model is shown the three definitions and the five printed columns, and nothing else", () => {
  const prompt = renderPrompt({ definitions: DEFINITIONS, rows: SHEET });
  const lines = prompt.split("\n\n", 2)[1].trimEnd().split("\n");
  assert.equal(lines.length, 100);
  assert.deepEqual(lines, SHEET.map((row) => `${String(row.position).padStart(3)}.  ${row.session}  ${row.cause}  ${row.causeKey}  cost ${row.cost}`));
  for (const label of ["wake", "digest", "drop"]) assert.ok(prompt.includes(`- ${label}: ${DEFINITIONS[label]}`), `definition of ${label}`);
  assert.doesNotMatch(prompt, /excluded|unreadable|6062884|#4074|stratified/, "no label, no exclusion mark, no provenance");
  assert.ok(renderPrompt({ definitions: DEFINITIONS, rows: SHEET.map((row) => ({ ...row, causeKey: `${row.causeKey} CHANGED` })) }).includes("CHANGED"), "control: the lines are built from the rows given");
});
