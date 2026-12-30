/** The labelled sheets that are read. */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { DEFINITIONS, made, SHEET, sheetOf,UNREADABLE } from "../triage-sample.test.support.ts";
import type { LabelRow } from "../triage-sample.types.ts";
import { loadLabels } from "./wake-labels.ts";

const tallyOfLabels = (rows: LabelRow[]) => {
  const counts: Record<string, number> = {};
  for (const row of rows) counts[row.label] = (counts[row.label] ?? 0) + 1;
  return counts;
};

after(() => { for (const directory of made) rmSync(directory, { recursive: true, force: true }); });

test("the fixture is the 100 rows of #4074: 60 wake, 36 digest, 4 drop, and exactly six unreadable ones", () => {
  assert.equal(SHEET.length, 100);
  assert.deepEqual(tallyOfLabels(SHEET), { wake: 60, digest: 36, drop: 4 });
  assert.deepEqual(SHEET.filter((row) => row.excluded).map((row) => row.position), UNREADABLE);
  assert.deepEqual(SHEET.map((row) => row.position), Array.from({ length: 100 }, (_, i) => i + 1), "positions are the sheet's numbering, 1 to 100");
  assert.ok(SHEET.filter((row) => row.excluded).every((row) => row.causeKey === "(no ledger line)" && row.label === "wake"), "an unreadable row is exactly one with no ledger line, labelled wake");
  assert.ok(SHEET.filter((row) => !row.excluded).every((row) => row.causeKey !== "(no ledger line)"));
  assert.notDeepEqual(tallyOfLabels(SHEET.slice(1)), { wake: 60, digest: 36, drop: 4 }, "control: losing a row changes the count this test reads");
  assert.deepEqual(Object.keys(DEFINITIONS), ["wake", "digest", "drop"]);
});

test("loadLabels refuses a sheet that is not whole: not a sheet, a position labelled twice, a label outside the three, a row with no cause", () => {
  const directory = mkdtempSync(join(tmpdir(), "triage-labels-"));
  made.push(directory);
  const write = (name: string, body: unknown) => { const file = join(directory, name); writeFileSync(file, JSON.stringify(body)); return file; };
  const first = sheetOf(1)[0];
  const whole = write("whole.json", { definitions: DEFINITIONS, rows: sheetOf(20) });
  assert.equal(loadLabels(whole).rows.length, 20, "positive control: a whole sheet loads");
  assert.throws(() => loadLabels(write("not-a-sheet.json", { rows: [] })), /is not a labelled sheet: it needs "definitions" and "rows"/);
  assert.throws(() => loadLabels(write("twice.json", { definitions: DEFINITIONS, rows: [...sheetOf(2), first] })), /position 1 is labelled twice/);
  assert.throws(() => loadLabels(write("maybe.json", { definitions: DEFINITIONS, rows: [{ ...first, label: "maybe" }] })), /label "maybe" is not one of wake \| digest \| drop/);
  assert.throws(() => loadLabels(write("no-cause.json", { definitions: DEFINITIONS, rows: [{ ...first, cause: "" }] })), /position 1 names no cause/);
});
