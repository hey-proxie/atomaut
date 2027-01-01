/**
 * A test that reads the tree through a wrapper of a tree-walking helper is a tree reader too (HEY-604). This file lists the sources itself, so it runs when one of them changes.
 */
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { buildImporterMap, loadSources } from "../../../scripts/rstest/import-graph.ts";
import type { ImporterMap } from "../../../scripts/rstest/index.types.ts";
import { selectTests, suiteTestFiles, type TestSelection, treeReadingModules } from "../../../scripts/rstest/select-tests.ts";
import { writeTree } from "./check-changed-checkout.test.support.ts";
import type { Tree } from "./check-changed-checkout.test.support.types.ts";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const MODULE_FILE = /\.(ts|tsx|mjs|js)$/;
const TEST_FILE = /\.test\.(ts|mjs)$/;

/** The modules outside `src/packaging/` that import a tree-reading module and are not followed to their tests, each with why that is right. */
const JUDGED_OUTSIDE: ReadonlyMap<string, string> = new Map([
  ["src/acceptance-commands/command-classes-and-declarations/closure-scope-reading.ts", "product code that follows the imports of the files it is given; following it selects hundreds of tests"],
]);

/** The modules of `importers` that wrap a tree-reading module where the selection does not follow them, and that nobody has judged. */
function unjudgedWrappers(importers: ImporterMap): string[] {
  const reading = new Set(treeReadingModules(importers));
  const found = [...reading].flatMap((module) => importers.get(module) ?? []).filter((path) => !TEST_FILE.test(path) && !reading.has(path) && !JUDGED_OUTSIDE.has(path));
  return [...new Set(found)];
}

const modulesUnder = (directory: string): string[] => readdirSync(join(ROOT, directory), { recursive: true, encoding: "utf8" }).map((name) => `${directory}/${name}`);
const repositoryModules = ["src", "plugins", "scripts"].flatMap(modulesUnder).filter((path) => MODULE_FILE.test(path) && !path.includes("node_modules/"));
const REPOSITORY = graphOf(ROOT, repositoryModules);

/** The tests selected over the tree of `files` when a new script is added. */
function selectedForNewFile(files: Tree): string[] {
  const root = writeTree(files);
  const graph = graphOf(root, Object.keys(files));
  return selectedFiles(selectTests({ changed: ["scripts/new.ts"], ...graph }));
}

function graphOf(root: string, paths: readonly string[]) {
  const sources = loadSources(root, paths);
  return { importers: buildImporterMap(root, sources), sources, testFiles: suiteTestFiles(paths) };
}

/** The test files of `selection`, which must not be a fallback. */
function selectedFiles(selection: TestSelection): string[] {
  assert.equal(selection.kind, "selected");
  return selection.kind === "selected" ? selection.tests.map((entry) => entry.file) : [];
}

const HELPER = "src/packaging/tool-copy/tool-source.ts";
const imports = (specifier: string): string => `import { read } from "${specifier}";\nexport const own = read;\n`;
const WRAPPED: Tree = { [HELPER]: "export const read = 1;\n", "src/packaging/census.ts": imports("./tool-copy/tool-source.ts") };

test("a new test file selects the git-spawn census and the gh call ratchet (HEY-604)", () => {
  const selection = selectTests({ changed: ["src/packaging/brand-new.test.ts"], ...REPOSITORY });
  const selected = new Set(selectedFiles(selection));
  for (const file of ["src/packaging/git-spawn/git-spawn-classification.test.ts", "src/packaging/gh-calls/gh-call-ratchet.test.ts"]) assert.ok(selected.has(file), file);
});

test("a new evals set selects the test that lists and reads every set (HEY-662)", () => {
  const selection = selectTests({ changed: ["evals/sets/brand-new.json"], ...REPOSITORY });
  assert.ok(selectedFiles(selection).includes("src/run-eval/set.test.ts"));
});

test("the pilot's README, a note no rule follows, selects the test that reads it (HEY-662)", () => {
  const selection = selectTests({ changed: ["evals/pilot/README.md"], ...REPOSITORY });
  assert.ok(selectedFiles(selection).includes("src/ticket-eval/calibrate/pilot-result.test.ts"));
});

test("a test behind one wrapper in `src/packaging/` is selected, and so is a test behind two", () => {
  const files: Tree = {
    ...WRAPPED,
    "src/packaging/program.ts": imports("./census.ts"),
    "src/packaging/one.test.ts": imports("./census.ts"),
    "src/packaging/two.test.ts": imports("./program.ts"),
  };
  assert.deepEqual(selectedForNewFile(files), ["src/packaging/one.test.ts", "src/packaging/two.test.ts"]);
});

test("a test behind a wrapper outside `src/packaging/` is not selected", () => {
  const files: Tree = {
    ...WRAPPED,
    "src/lib/elsewhere.ts": imports("../packaging/tool-copy/tool-source.ts"),
    "src/packaging/through-elsewhere.test.ts": imports("../lib/elsewhere.ts"),
  };
  assert.deepEqual(selectedForNewFile(files), []);
});

test("a test is not a wrapper: what imports a test that reads the tree is not selected for it", () => {
  const files: Tree = {
    ...WRAPPED,
    "src/packaging/reader.test.ts": imports("./census.ts"),
    "src/packaging/beside.test.ts": imports("./reader.test.ts"),
  };
  assert.deepEqual(selectedForNewFile(files), ["src/packaging/reader.test.ts"]);
});

test("two wrappers that import each other end the walk", () => {
  const files: Tree = {
    [HELPER]: "export const read = 1;\n",
    "src/packaging/first.ts": `${imports("./tool-copy/tool-source.ts")}import "./second.ts";\n`,
    "src/packaging/second.ts": 'import "./first.ts";\nexport const read = 1;\n',
    "src/packaging/cycle.test.ts": imports("./second.ts"),
  };
  assert.deepEqual(selectedForNewFile(files), ["src/packaging/cycle.test.ts"]);
});

test("a test that takes `moduleSource` and a wrapper reads the whole tree, not only the modules it names", () => {
  const files: Tree = {
    ...WRAPPED,
    "src/lib/source-reading/source-text-reads.ts": "export const moduleSource = (file: string) => file;\n",
    "src/packaging/both.test.ts": `import { moduleSource } from "../lib/source-reading/source-text-reads.ts";\n${imports("./census.ts")}moduleSource("host-units.ts");\n`,
  };
  assert.deepEqual(selectedForNewFile(files), ["src/packaging/both.test.ts"]);
});

test("every module outside `src/packaging/` that wraps a tree-reading module has been judged", () => {
  assert.deepEqual(
    unjudgedWrappers(REPOSITORY.importers),
    [],
    "the selection does not follow these to their tests: move each under src/packaging/, or list it in JUDGED_OUTSIDE with a reason",
  );
});

test("a new wrapper outside `src/packaging/` is named, and one inside it and a test are not", () => {
  const files: Tree = {
    ...WRAPPED,
    "src/lib/elsewhere.ts": imports("../packaging/census.ts"),
    "src/lib/elsewhere.test.ts": imports("../packaging/census.ts"),
  };
  const { importers } = graphOf(writeTree(files), Object.keys(files));
  assert.deepEqual(unjudgedWrappers(importers), ["src/lib/elsewhere.ts"]);
});
