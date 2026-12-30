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

const FORMS = [["rstest"], ["node", "/repo/node_modules/@rstest/core/bin/rstest.js"]];

test("HEY-599: a one-shot run is read with the word `run` or without, and with its verb behind options", () => {
  const oneShot = [
    [], ["src"], ["--coverage"], ["a.test.ts"], ["run"], ["run", "-w"], ["--config", "c.ts", "run"], ["-c", "list"], ["--config", "list"], ["--coverage", "-t", "list"],
    ["--config=c.ts", "src", "list"], ["-t", "list"], ["--testNamePattern", "list"], ["--project", "list"], ["--reporter", "list"], ["--reporters", "list"], ["--config=c.ts"],
    ["src", "list"], ["--coverage", "src"], ["--", "list"], ["--", "-w"], ["-t", "one", "--", "--watch"], ["--watch=false"], ["-w=false"], ["--watch", "false"], ["-w", "false"],
    ["--no-watch"], ["--watch", "--no-watch"], ["--no-watch", "-w"], ["--watch=false", "-w"], ["-w=false", "--watch"], ["-w", "false", "--no-watch"], ["--watch=true", "run"],
  ];
  for (const rstest of FORMS) for (const words of oneShot) assert.equal(isRstestRun([...rstest, ...words]), true, [...rstest, ...words].join(" "));
});

test("HEY-599: a run that watches, lists, merges or initialises is no one-shot run", () => {
  const other = [
    ["watch"], ["-t", "one", "watch"], ["-w"], ["--watch"], ["--watch=true"], ["src", "-w"], ["-uw"], ["-wu"], ["-w", "--", "src"], ["-w", "run"], ["--watch", "run"],
    ["--no-watch", "--watch"], ["-w", "--no-watch"], ["-uw", "--no-watch"], ["-w", "--watch=false"], ["--no-watch", "-w", "--watch"], ["--watch", "-t", "run"], ["-w", "-c", "run"], ["list"], ["--config", "c.ts", "list"], ["--config=c.ts", "list"], ["--shard", "1/1", "list"], ["--globals", "list"], ["merge-reports"], ["init"],
  ];
  for (const rstest of FORMS) for (const words of other) assert.equal(isRstestRun([...rstest, ...words]), false, [...rstest, ...words].join(" "));
});

test("HEY-599: a program that is not rstest is no run of it, with the word `run` or without", () => {
  for (const argv of [["node", "other.js"], ["node", "other.js", "run"], ["node"], ["sh", "rstest.js"], ["not-rstest", "run"]]) assert.equal(isRstestRun(argv), false, argv.join(" "));
  assert.equal(isNamedFilesRun(["node", "--test", "a.test.ts"], { exists: () => true }), false);
});

test("HEY-599: named files are no suite without the word `run` too, and a run that watches them is none of these", () => {
  const seams = { exists: () => true };
  for (const rstest of FORMS) {
    for (const words of [["a.test.ts"], ["--config", "c.ts", "a.test.ts"], ["-t", "list", "a.test.ts"], ["--config", "c.ts", "run", "a.test.ts"]]) {
      assert.equal(isNamedFilesRun([...rstest, ...words], seams), true, words.join(" "));
    }
    for (const words of [["-w", "a.test.ts"], ["watch", "a.test.ts"], ["list", "a.test.ts"], ["src"]]) assert.equal(isNamedFilesRun([...rstest, ...words], seams), false, words.join(" "));
  }
});
