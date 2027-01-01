/**
 * The published table of the pilot, `evals/pilot/`: it covers every case of the pilot, each proved or marked with its reason, its totals are its rows', and it holds nothing private.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import type { PilotEntry } from "../pilot.types.ts";
import type { Table } from "./calibrate.types.ts";
import { caseTable, setAsideList, tableOf, totalsLine } from "./table.ts";

/** The text at `url`. Each caller spells its path whole, so that `check:changed` selects this file for a change to it (HEY-662). */
const read = (url: URL): string => readFileSync(url, "utf8");
const pilot = JSON.parse(read(new URL("../../../evals/sets/pilot.json", import.meta.url))) as PilotEntry[];
const result = JSON.parse(read(new URL("../../../evals/pilot/result.json", import.meta.url))) as Table;
const readme = read(new URL("../../../evals/pilot/README.md", import.meta.url));

const named = (entries: readonly (readonly [string, number | null])[]) => entries.map(([ticket, pull]) => `${ticket} ${pull}`).toSorted((a, b) => a.localeCompare(b));

test("the table names exactly the tickets of the pilot, each with its pull request", () => {
  const rows = result.rows.map(({ ticket, pullRequest }) => [ticket, pullRequest] as const);
  const entries = pilot.map(({ ticket, mergedPr }) => [ticket, mergedPr] as const);
  assert.deepEqual(named(rows), named(entries));
});

test("a scorable case was proved: the merged solution passes and the untouched base fails; any other says why", () => {
  for (const { ticket, scorable, reason, merged, base, targets } of result.rows) {
    if (scorable) assert.deepEqual([reason, merged, base, targets > 0], [null, "passed", "failed", true], ticket);
    else assert.ok(reason, ticket);
  }
});

test("the totals and the published tables are those of the rows", () => {
  assert.deepEqual(result, tableOf(result.rows, result));
  for (const part of [totalsLine(result), caseTable(result), setAsideList(result)]) assert.ok(readme.includes(part), part.slice(0, 80));
});

test("a list with no kept error line says it is not grouped, and guesses nothing of what a test needs", () => {
  assert.ok(result.rows.every(({ setAside }) => setAside.every(({ need }) => need === undefined)));
  assert.match(readme, /The list is not grouped by what each test needs from the host: the calibration kept no output per test, so that cannot be known\./);
  assert.doesNotMatch(readme, /From their files and titles/);
});

test("neither file holds an absolute path, a home folder or an address", () => {
  for (const text of [JSON.stringify(result, null, 1), readme]) assert.doesNotMatch(text, /(^|[\s"'`(=])(\/home\/|\/Users\/|\/tmp\/|~\/)|[\w.+-]+@[\w-]+\.[a-z]{2,}|\b\d{1,3}(\.\d{1,3}){3}\b/m);
});
