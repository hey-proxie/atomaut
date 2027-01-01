import assert from "node:assert/strict";
import { test } from "node:test";

import { plannedTests } from "./plan-output.ts";

const HEAD = ["check:changed against 0123456789: 2 changed files", "lint: FALLBACK, the whole tree", "  src/lint.test.ts: a config"];

test("the selected test files are those listed under the selection", () => {
  const output = [...HEAD, "tests: 2 of 9: the tests that import or name a changed file (2)", "reused: 0 of 2", "  src/a.test.ts: reaches a", "  plugins/b.test.mjs: names b (reused: passed in the last run)", "  (no test imports or names docs/x.md)"];
  assert.deepEqual(plannedTests(output.join("\n")), { isWholeSuite: false, files: ["src/a.test.ts", "plugins/b.test.mjs"] });
});

test("a FALLBACK is the whole suite, with no file named", () => {
  const output = [...HEAD, "tests: 9 of 9: FALLBACK, package.json: a config", "  package.json: a config"];
  assert.deepEqual(plannedTests(output.join("\n")), { isWholeSuite: true, files: [] });
});

test("output with no selection is none", () => {
  assert.equal(plannedTests(HEAD.join("\n")), null);
});
