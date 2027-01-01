import assert from "node:assert/strict";
import { test } from "node:test";

import type { Row } from "./calibrate.types.ts";
import { published, renderTable, setAsideList, tableOf, totalsLine } from "./table.ts";

const row = (changes: Partial<Row>): Row => ({ ticket: "ABC-1", pullRequest: 7, set: "development", scorable: true, reason: null, merged: "passed", base: "failed", targets: 2, guards: 3, setAside: [], ...changes });
const SHARED = { file: "a.test.ts", title: "on a mac", kind: "skipped" } as const;
const ROWS = [
  row({ setAside: [{ file: "a.test.ts", title: "needs a cgroup", kind: "failed" }, SHARED] }),
  row({ ticket: "ABC-2", pullRequest: null, scorable: false, reason: "no a | b", merged: null, base: null, setAside: [{ file: "b.test.ts", title: "", kind: "unsteady" }, SHARED] }),
];
const TABLE = tableOf(ROWS, { measuredAt: "2027-01-01T00:00:00.000Z", node: "v24" });

test("the totals say how many cases are scorable and how many tests were set aside, by kind", () => {
  assert.deepEqual([TABLE.cases, TABLE.scorable, TABLE.setAside], [2, 1, 4]);
  assert.equal(totalsLine(TABLE), "1 of 2 cases are scorable. 4 tests were set aside: 1 failed on the merged solution, 2 skipped, 1 unsteady.");
});

test("a published test names what its error line holds, never the line, and the list is grouped by it", () => {
  const lines = ["its cgroup is read-only", "no suite slot is free", "herdr is not running", "Failed", undefined];
  const tests = lines.map((error, at) => published({ file: "a.test.ts", title: `t${at}`, kind: error === undefined ? "skipped" : "failed", ...(error !== undefined && { error }) }));
  assert.deepEqual(tests.map(({ need }) => need), ["cgroup", "suite-slots", "herdr", "not-named", undefined]);
  assert.equal(JSON.stringify(tests).includes("read-only"), false);
  const list = setAsideList(tableOf([row({ setAside: tests })], { measuredAt: null, node: null }));
  assert.deepEqual(list.split("\n").filter((line) => line !== "").map((line) => line.replace(/^- .*?: (t\d).*$/, "$1")), [
    "### The error line names a cgroup or systemd", "t0", "### The error line names the suite slots", "t1", "### The error line names herdr", "t2",
    "### The error line names none of these", "t3", "### No error line is kept (a skipped test has none)", "t4",
  ]);
  assert.equal(setAsideList(TABLE).includes("###"), false);
});

test("the table has a row for each case and names each set-aside test once, with its cases", () => {
  const text = renderTable(TABLE);
  assert.match(text, /^\| ABC-1 \| #7 \| development \| yes \| passed \| failed \| 2 \| 3 \| 2 \|$/m);
  assert.match(text, /^\| ABC-2 \| \? \| development \| no: no a \\\| b \| - \| - \| 2 \| 3 \| 2 \|$/m);
  assert.match(text, /^- `a\.test\.ts`: needs a cgroup \(failed on the merged solution\): ABC-1$/m);
  assert.deepEqual(text.match(/on a mac.*$/gm), ["on a mac (skipped): ABC-1, ABC-2"]);
  assert.match(text, /^- `b\.test\.ts` \(the whole file\) \(unsteady\): ABC-2$/m);
});
