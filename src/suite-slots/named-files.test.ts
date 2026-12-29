/** Which runs are of a few named test files, and so no suite (HEY-552). */
import assert from "node:assert/strict";
import { test } from "node:test";

import { isNamedFilesRun, isRstestRun } from "./named-files.ts";

const RSTEST = ["node", "/repo/node_modules/@rstest/core/bin/rstest.js", "run"];
const isNamed = (...words: string[]): boolean => isNamedFilesRun([...RSTEST, ...words], { cwd: "/repo", exists: (path) => !path.includes("missing") });

test("one to four test files that exist are no suite, past the options whose value is read", () => {
  assert.equal(isNamed("src/a.test.ts"), true);
  assert.equal(isNamed("--config", "scripts/rstest/rstest.config.ts", "a.test.ts", "b.test.tsx", "c.test.mts", "d.test.js"), true);
  assert.equal(isNamed("-c", "c.ts", "-t", "waits", "--testNamePattern=x", "--project", "p", "--reporter=dot", "a.test.ts"), true);
  assert.equal(isNamedFilesRun(["rstest", "run", "a.test.ts"], { exists: () => true }), true);
});

test("no file, five files, or a word that is no test file that exists makes it a suite", () => {
  assert.equal(isNamed(), false);
  assert.equal(isNamed("--config", "c.ts"), false);
  assert.equal(isNamed("a.test.ts", "b.test.ts", "c.test.ts", "d.test.ts", "e.test.ts"), false);
  assert.equal(isNamed("a.test.ts", "src/lib"), false);
  assert.equal(isNamed("missing.test.ts"), false);
  assert.equal(isNamed("a.test.ts", "a.ts"), false);
});

test("a host or a page test is a suite, since it loads the machine or starts browsers", () => {
  assert.equal(isNamed("a.host.test.ts"), false);
  assert.equal(isNamed("a.page.test.ts"), false);
  assert.equal(isNamed("a.test.ts", "b.page.test.tsx"), false);
});

test("an option that is not read here makes it a suite, so that no value of one is taken for a file", () => {
  assert.equal(isNamed("--shard", "1/2", "a.test.ts"), false);
  assert.equal(isNamed("--coverage", "a.test.ts"), false);
});

test("only an `rstest run` is read at all", () => {
  assert.equal(isRstestRun(RSTEST), true);
  assert.equal(isRstestRun(["node", "rstest.js", "list"]), false);
  assert.equal(isRstestRun(["node", "other.js", "run"]), false);
  assert.equal(isNamedFilesRun(["node", "--test", "a.test.ts"], { exists: () => true }), false);
});
