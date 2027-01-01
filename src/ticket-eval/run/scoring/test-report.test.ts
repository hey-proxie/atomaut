import assert from "node:assert/strict";
import { test } from "node:test";

import { keyOf, parseTestReport } from "./test-report.ts";

const listed = (fullName: string, status: string, name?: string) => ({ testPath: "a.test.ts", fullName, status, ...(name !== undefined && { name }) });
const textOf = (...tests: unknown[]) => JSON.stringify({ tests });

test("each test is read by its file and full title, with its own title as its name", () => {
  const run = parseTestReport(textOf(listed("group > adds", "pass", "adds"), listed("skips", "skip"), listed("later", "todo"), listed("breaks", "fail")));
  assert.deepEqual(run?.get(keyOf({ file: "a.test.ts", title: "group > adds" })), { file: "a.test.ts", title: "group > adds", name: "adds", status: "passed" });
  const byName = Object.fromEntries((run?.values().filter(({ title }) => title !== "") ?? []).map(({ name, status }) => [name, status]));
  assert.deepEqual(byName, { adds: "passed", skips: "skipped", later: "skipped", breaks: "failed" });
});

test("a title that ran twice counts by its worst result, whichever came first", () => {
  for (const order of [["pass", "fail"], ["fail", "pass"], ["skip", "fail"], ["fail", "skip"]]) {
    const run = parseTestReport(textOf(...order.map((status) => listed("same", status))));
    assert.equal(run?.get(keyOf({ file: "a.test.ts", title: "same" }))?.status, "failed");
  }
});

test("the error line of a test, of a file and of the run is read with it", () => {
  const errors = [{ message: "boom\nmore" }];
  const run = parseTestReport(JSON.stringify({ tests: [{ ...listed("breaks", "fail"), errors }], files: [{ testPath: "a.test.ts", status: "fail", errors }], unhandledErrors: errors }));
  assert.deepEqual([...(run?.values() ?? [])].map(({ error }) => error), ["boom", "boom", "boom"]);
});

test("what is no report is none", () => {
  for (const text of ["", "no", "{}", textOf(null), textOf({ fullName: "x", status: "pass" }), textOf({ testPath: "a", status: "pass" }), textOf(listed("x", "odd")), "null"]) assert.equal(parseTestReport(text), null, text);
});
