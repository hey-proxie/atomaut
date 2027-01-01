/** HEY-662: a data file is read by the tests that list its folder and those that import a module naming it; under `evals/` and `journeys/` one that neither accounts for runs the whole suite. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { buildImporterMap, loadSources } from "../../../scripts/rstest/import-graph.ts";
import { selectTests, suiteTestFiles, type TestSelection } from "../../../scripts/rstest/select-tests.ts";
import { writeTree } from "./check-changed-checkout.test.support.ts";
import type { Tree } from "./check-changed-checkout.test.support.types.ts";

const lists = (folder: string): string => `import { readdirSync } from "node:fs";\nreaddirSync(new URL("${folder}", import.meta.url));\n`;

function testsFor(files: Tree, ...changed: string[]): string[] {
  const selection = selectionFor(files, ...changed);
  assert.equal(selection.kind, "selected", JSON.stringify(selection));
  return selection.kind === "selected" ? selection.tests.map(({ file }) => file) : [];
}

function selectionFor(files: Tree, ...changed: string[]): TestSelection {
  const root = writeTree(files);
  const paths = Object.keys(files).filter((path) => path.endsWith(".ts"));
  const sources = loadSources(root, paths);
  return selectTests({ changed, testFiles: suiteTestFiles(paths), importers: buildImporterMap(root, sources), sources });
}

function fallbacksFor(files: Tree, ...changed: string[]): string[] {
  const selection = selectionFor(files, ...changed);
  return selection.kind === "fallback" ? selection.fallbacks.map(({ path }) => path) : [];
}

const NAMES_FOLDER: Tree = {
  "src/x/recorded.ts": 'export const RECORDED = new URL("../../evals/review/", import.meta.url);\n',
  "src/x/recorded.test.ts": 'import { RECORDED } from "./recorded.ts";\nRECORDED;\n',
  "src/x/other.test.ts": "export {};\n",
};

test("a new file in a listed evals folder selects the test that lists it, and not one that lists only the root", () => {
  const files: Tree = { "src/x/lists-sets.test.ts": lists("../../evals/sets/"), "src/x/lists-root.test.ts": lists("../../") };
  assert.deepEqual(testsFor(files, "evals/sets/new.json"), ["src/x/lists-sets.test.ts"]);
});

test("an evals folder listed by a joined path selects its test, with no whole-suite fallback", () => {
  const files: Tree = { "src/x/joined.test.ts": 'import { readdirSync } from "node:fs";\nimport { join } from "node:path";\nreaddirSync(join(process.cwd(), "evals", "sets"));\n' };
  assert.deepEqual(testsFor(files, "evals/sets/new.json"), ["src/x/joined.test.ts"]);
});

test("a plugins data file that one test names and another lists selects both", () => {
  const files: Tree = {
    "src/x/names.test.ts": 'const manifest = "plugins/linear/package.json";\nmanifest;\n',
    "src/x/lists.test.ts": lists("../../plugins/linear/"),
  };
  assert.deepEqual(testsFor(files, "plugins/linear/package.json"), ["src/x/lists.test.ts", "src/x/names.test.ts"]);
});

test("a file below a folder that a module names selects the test that imports the module", () => {
  assert.deepEqual(testsFor(NAMES_FOLDER, "evals/review/case/diff.patch"), ["src/x/recorded.test.ts"]);
});

test("a data file that one test names by a relative path keeps it beside the tests of the folder's module", () => {
  const files: Tree = {
    ...NAMES_FOLDER,
    "src/x/reads-one.test.ts": 'new URL("../../evals/review/case/pull.json", import.meta.url);\n',
    "evals/review/case/pull.json": "{}\n",
  };
  assert.deepEqual(testsFor(files, "evals/review/case/pull.json"), ["src/x/reads-one.test.ts", "src/x/recorded.test.ts"]);
});

test("a data file selects no test that reads the whole tree", () => {
  const files: Tree = { "src/x/tracked.test.ts": 'const command = "ls-files";\ncommand;\n', "src/x/names.test.ts": 'const data = "src/x/data.json";\ndata;\n' };
  assert.deepEqual(testsFor(files, "src/x/data.json"), ["src/x/names.test.ts"]);
});

test("a folder a module names in a plain string is followed", () => {
  const files: Tree = { "src/x/recorded.ts": 'export const RECORDED = "../../evals/review/";\n', "src/x/recorded.test.ts": 'import { RECORDED } from "./recorded.ts";\nRECORDED;\n' };
  assert.deepEqual(testsFor(files, "evals/review/case/diff.patch"), ["src/x/recorded.test.ts"]);
});

test("an evals README that a module names by its own path still selects the module's tests", () => {
  const files: Tree = {
    "src/x/notes.ts": 'export const NOTES = new URL("../../evals/new/README.md", import.meta.url);\n',
    "src/x/notes.test.ts": 'import { NOTES } from "./notes.ts";\nNOTES;\n',
    "evals/new/README.md": "x\n",
  };
  assert.deepEqual(testsFor(files, "evals/new/README.md"), ["src/x/notes.test.ts"]);
});

test("data outside the source and data roots that nothing reads runs no test", () => {
  assert.deepEqual(testsFor(NAMES_FOLDER, "notes/new.json"), []);
});

test("two changed files below one named folder are both accounted for", () => {
  assert.deepEqual(testsFor(NAMES_FOLDER, "evals/review/case/diff.patch", "evals/review/case/pull.json"), ["src/x/recorded.test.ts"]);
});

test("a data file takes no source file's credit for a module that names both", () => {
  const files: Tree = {
    "src/x/both.ts": 'export const BOTH = [new URL("../../evals/review/", import.meta.url), new URL("./data.json", import.meta.url)];\n',
    "src/x/both.test.ts": 'import { BOTH } from "./both.ts";\nBOTH;\n',
    "src/x/data.json": "{}\n",
  };
  assert.deepEqual(testsFor(files, "evals/review/case/pull.json", "src/x/data.json"), ["src/x/both.test.ts"]);
});

test("a data file that a test only names by its path is accounted for", () => {
  const files: Tree = { "src/x/names.test.ts": 'const stored = "evals/new/result.json";\nstored;\n' };
  assert.deepEqual(testsFor(files, "evals/new/result.json"), ["src/x/names.test.ts"]);
});

test("a folder that only a module no test imports names accounts for nothing", () => {
  const files: Tree = { "scripts/x/run.ts": 'export const RECORDED = new URL("../../evals/review/", import.meta.url);\n' };
  assert.deepEqual(fallbacksFor(files, "evals/review/case/pull.json"), ["evals/review/case/pull.json"]);
});

test("a journeys data file and an evals file that nothing accounts for fall back to the whole suite", () => {
  for (const path of ["journeys/new.json", "evals/new/result.json"]) assert.deepEqual(fallbacksFor(NAMES_FOLDER, path), [path]);
});

test("an evals README that nobody names selects nothing", () => {
  assert.deepEqual(testsFor(NAMES_FOLDER, "evals/new/README.md"), []);
});
