/**
 * WHICH TESTS REACH A FILE, for `atomaut break-check` (HEY-439): `node scripts/tests-reaching.ts <checkout> <file>...` prints the test command and, for each file, its test files, each with how many imports
 * lie between them. It reads with the graph `check:changed` selects from. A file outside the graph's roots is left out of the answer. The tool does not ship `scripts/`, so it starts the checkout's own copy.
 */
import type { ReachingTest } from "../src/break-check/index.types.ts";
import { readTree } from "./check-plan.ts";
import type { Tree } from "./check-plan.types.ts";
import { isEntryScript } from "./lint-cache.ts";
import { builtUsers, withBuiltImporters } from "./rstest/built-paths.ts";
import { unitsOfSource } from "./rstest/declaration-graph.ts";
import { filesReaching } from "./rstest/import-graph.ts";

/** How `break-check` runs test files here: one worker in each run, and the report where the toolchain writes a summary. */
const RUN = {
  command: ["node_modules/.bin/rstest", "run", "--config", "scripts/rstest/rstest.config.ts", "--pool.maxWorkers=1"],
  bailArguments: ["--bail=1"],
  reportName: "A11Y_RSTEST_SUMMARY_FILE",
};

/** The answer for `files` of the checkout at `root`. */
export function testsReaching(root: string, files: readonly string[]) {
  const tree = readTree(root);
  const graph = withBuiltImporters(tree.importers, builtUsers(tree.sources, unitsOfSource));
  const known = new Set(tree.sources.map((source) => source.path));
  const answered = files.filter((file) => known.has(file)).map((file) => [file, reachingOf(graph, tree, file)]);
  return { ...RUN, files: Object.fromEntries(answered) };
}

/** The test files among `testFiles` that reach `file` through `graph`, which is over `sources`, each with how many imports lie between. */
function reachingOf(graph: Tree["importers"], { sources, testFiles }: Tree, file: string): ReachingTest[] {
  const reached = filesReaching(graph, sources, { changed: [file] });
  const reaching = testFiles.filter((test) => test === file || reached.has(test));
  return reaching.map((test) => ({ test, distance: test === file ? 0 : reached.get(test)!.via.length }));
}

if (isEntryScript(import.meta.url)) {
  const [root, ...files] = process.argv.slice(2);
  process.stdout.write(JSON.stringify(testsReaching(root!, files)));
}
