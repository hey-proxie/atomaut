import assert from "node:assert/strict";
import { test } from "node:test";

import type { SetAside, TestRun } from "../run/scoring/scoring.types.ts";
import { keyOf } from "../run/scoring/test-report.ts";
import { ticketTestAmong } from "./ticket-tests.ts";

const BEFORE = 'test("same", () => one()); test.skipIf(a)("guarded", () => two()); test("edited", () => three());';
const AFTER = 'test("same", () => one()); test.skipIf(b)("guarded", () => two()); test("edited", () => four()); test("added", () => five());';
const aside = (title: string, file = "a.test.ts"): SetAside => ({ file, title, kind: "failed" });
const names: TestRun = new Map(["same", "guarded", "edited", "added", "made 1"].map((title) => [keyOf({ file: "a.test.ts", title }), { file: "a.test.ts", title, name: title, status: "failed" }]));
const amongSources = (before: string | null) => (test: SetAside) =>
  ticketTestAmong([test], { heldOutFiles: ["a.test.ts"], names, before: () => before, after: () => AFTER });
const among = amongSources(BEFORE);

test("a test that is new or whose source changed is the ticket's, and one left as it was is not", () => {
  assert.equal(among(aside("same")), null);
  for (const title of ["guarded", "edited", "added"]) assert.deepEqual(among(aside(title)), aside(title), title);
});

test("a test in a file the merged work did not change is not the ticket's", () => {
  assert.equal(among(aside("added", "other.test.ts")), null);
});

test("what cannot be found counts as the ticket's: a made title, a whole file, a test no run names, or a file with no earlier version", () => {
  assert.deepEqual(among(aside("made 1")), aside("made 1"));
  assert.deepEqual(among(aside("")), aside(""));
  assert.deepEqual(among(aside("unnamed")), aside("unnamed"));
  assert.deepEqual(amongSources(null)(aside("same")), aside("same"));
});
