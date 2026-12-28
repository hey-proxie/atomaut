// @ts-check
import assert from "node:assert/strict";
import { test } from "node:test";

import { statusPaths } from "./status-paths.ts";

const nul = (...fields: string[]) => fields.map((field) => `${field}\0`).join("");

test("HEY-376: empty output names no path", () => {
  assert.deepEqual(statusPaths(""), []);
});

test("HEY-376: a path follows its two status letters and a space, and is not trimmed, unquoted or cut", () => {
  assert.deepEqual(statusPaths(nul(" M a file.ts", "?? café.ts", "A  x -> y.ts", ' M "q".ts ')), ["a file.ts", "café.ts", "x -> y.ts", '"q".ts ']);
});

test("HEY-376: a rename or copy in either column gives its new path, and the entry after its old one is read", () => {
  for (const letters of ["R ", " R", "C ", " C"]) {
    assert.deepEqual(statusPaths(nul(`${letters} new name.ts`, "old name.ts", " M next.ts")), ["new name.ts", "next.ts"], `status ${JSON.stringify(letters)}`);
  }
});
