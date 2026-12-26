/**
 * Which end-to-end test files a change affects (HEY-441): each one it adds or changes, and each one that loads a changed SUPPORT file at any depth.
 * A support file is a module, or a data file named by a relative path, that no program of the product loads and some test does, read from the import graph and not from the file's name. The product is what is reached from a module something starts:
 * `bin.ts` and its commands, a module with a main guard, a plugin, a decision class, the UI, or a path written in `package.json`, a workflow or a host unit.
 * It needs no installed package, so CI chooses before it installs.
 */
import { posix } from "node:path";
import { compareCodeUnits } from "../../src/lib/code-unit-order.ts";
import { buildImporterMap, readImportsOf } from "../rstest/import-graph.ts";
import type { ImporterMap, SourceText } from "../rstest/index.types.ts";
import type { ChooseInput, Loaded } from "./choose.types.ts";

const END_TO_END = /\.e2e\.test\.(ts|mjs)$/;
const TEST_FILE = /\.test\.(ts|tsx|mjs)$/;
/** The same suites the runner includes, so a file outside them is never handed to it. */
const SUITE_ROOTS = /^(src|plugins)\//;
/** A main guard. Reading `process.argv[1]` alone is not one: a test-support script reads its argument there. */
const STARTS_ITSELF = /^#!|import\.meta\.main\b|import\.meta\.url\s*===|===\s*import\.meta\.url|process\.argv\[1\]\s*===|isEntryScript\(import\.meta/m;
const MODULE = /\.(ts|tsx|mjs|js)$/;
const LOADED_BY_A_BUILT_PATH = /^(src\/bin\.ts|ui\/.+|plugins\/[^/]+\/index\.ts|src\/decision-run\/classes\/.+)$/;
const COMMAND_TABLE = "src/commands.ts";
const COMMAND = /"[\w:.-]+":\s*"([\w./-]+\.ts)"/g;

const isEndToEnd = (path: string): boolean => SUITE_ROOTS.test(path) && END_TO_END.test(path);

/**
 * The end-to-end test files to run: the changed ones first, then those that load a changed support file, the most directly loading first.
 * @param input what to choose from
 */
export function chooseFiles(input: ChooseInput): string[] {
  const present = new Set(input.sources.map((source) => source.path));
  const changed = input.changed.filter((path) => present.has(path) || isData(path));
  const importers = buildImporterMap(input.root, input.sources);
  const product = productModules(input);
  const support = changed.filter((path) => !TEST_FILE.test(path) && !isLoadedByProduct(path, { product, importers }));
  return [...new Set([...changed.filter(isEndToEnd), ...testsLoading(importers, support)])];
}

const isData = (path: string): boolean => SUITE_ROOTS.test(path) && !MODULE.test(path);

const isLoadedByProduct = (path: string, { product, importers }: Loaded): boolean => product.has(path) || (importers.get(path) ?? []).some((importer) => product.has(importer));

/** The end-to-end files that reach one of `support` through `importers`, one level of the graph after another. */
function testsLoading(importers: ImporterMap, support: readonly string[]): string[] {
  const seen = new Set(support);
  const tests: string[] = [];
  let level: readonly string[] = support;
  while (level.length > 0) {
    level = level.flatMap((path) => importers.get(path) ?? []).filter((path) => isFirstVisit(seen, path));
    tests.push(...level.filter(isEndToEnd).toSorted(compareCodeUnits));
  }
  return tests;
}

function isFirstVisit(seen: Set<string>, path: string): boolean {
  if (seen.has(path)) return false;
  seen.add(path);
  return true;
}

/** Every module the product loads: the ones of `sources` something starts, `startedBy` naming some, and all they import under `root`. */
function productModules({ root, sources, startedBy }: ChooseInput): Set<string> {
  const byPath = new Map(sources.filter((source) => !TEST_FILE.test(source.path)).map((source) => [source.path, source]));
  const commands = commandModules(byPath.get(COMMAND_TABLE));
  const entries = byPath.values().filter((source) => isStarted(source, startedBy) || commands.has(source.path)).map((source) => source.path).toArray();
  const product = new Set(entries);
  let level: readonly string[] = entries;
  while (level.length > 0) {
    level = level.flatMap((path) => readImportsOf(root, byPath.get(path)!)).filter((path) => byPath.has(path) && isFirstVisit(product, path));
  }
  return product;
}

const isStarted = ({ path, text }: SourceText, startedBy: string): boolean => LOADED_BY_A_BUILT_PATH.test(path) || STARTS_ITSELF.test(text) || startedBy.includes(path);

/** The modules the command `table` runs, which it names without `./`, so that no import leads to them. */
function commandModules(table: SourceText | undefined): Set<string> {
  return new Set((table?.text ?? "").matchAll(COMMAND).map(([, module]) => posix.join(posix.dirname(COMMAND_TABLE), module!)));
}
