/**
 * CI runs every suite on every push and remains the gate (`.github/workflows/ci.yml` is not changed by this). This file only decides what a worker runs while it works.
 */
import { builtUsers, withBuiltImporters } from "./built-paths.ts";
import type { ChangedDeclarations } from "./changed-declarations.types.ts";
import { filesReachingDeclarations, seedsOf, unitsOfSource } from "./declaration-graph.ts";
import { isUnderDataRoot, testedData, withFolderNamers } from "./folder-namers.ts";
import { filesReaching } from "./import-graph.ts";
import type { Declarations, Fallback, ImporterMap, LintScope, Origin, Reach, SelectedTest, SourceAt, SourceText, TestSelection } from "./index.types.ts";
import { moduleSourcePlaces } from "./module-source-reads.ts";
import { folderReaders, whyRead } from "./page-readers.ts";
import { listedPlaces } from "./repository-listings.ts";
import type { Accounting, FallbackRule, Followed, Known, ReachOf, Readers, SelectionInput, TestReachInput, TreeReach, TreeReader } from "./select-tests.types.ts";
export type { TestSelection } from "./index.types.ts";

const MODULE_FILE = /\.(ts|tsx|mjs|js)$/;
const LINTED_FILE = /\.(ts|tsx|astro)$/;
const LINTED_ROOTS = ["src/", "scripts/", "plugins/", "ui/"] as const;
const IGNORED_FOR_LINT = ["ui/dist/", "ui/.astro/", "ui/node_modules/"] as const;
/**
 * The root suite's `include` globs (`scripts/rstest/rstest.config.ts`), each as the `<root>**\/*<suffix>` it is; `check-changed-selection.test.ts` holds this list equal to the config's.
 * A test in `ui/` runs under `pnpm ui:test`, and a `.test.tsx` or a `plugins/**\/*.test.mjs` is run by no suite, so none of them is a suite test.
 */
export const SUITE_TEST_FILES = [
  { root: "src/", suffix: ".test.ts" },
  { root: "src/", suffix: ".test.mjs" },
  { root: "plugins/", suffix: ".test.ts" },
] as const;
/** Paths a change to which can only be judged by running the code, not by reading it: data, notes and shell a test may read by a path it builds. */
const OPAQUE_ROOTS = ["src/", "plugins/", "scripts/", "host/"] as const;
/** A page under `docs/`, such as an ADR or a guide: nothing imports it, and a test that lists its folder judges the set of them. */
const DOCS_PAGE = /^docs\/.+\.md$/;
/** Paths no test in the root suite reads by a path it builds: notes, changesets, and the UI package (which has its own `pnpm ui:test`). A change that is only these selects no test. */
const NOT_READ_BY_ROOT_SUITE = [/^plugins\/(.+\/)?README\.md$/, /^\.changeset\//, /^\.acceptance\//, /^docs\//, /^CHANGELOG\.md$/, /^evals\/(.+\/)?README\.md$/, /^LICENSE$/, /^README\.md$/, /^AGENTS\.md$/, /^CLAUDE\.md$/, /^ui\//];

/**
 * The modules that walk the source tree for the tests that pin it (what a file may spawn, call or import). A test that imports one of them or a wrapper of one (`treeReadingModules`),
 * and a test that lists a directory of the repository or the tracked files itself (`readsRepositoryTree`), is a TREE READER: it names no file it forbids, so no import leads to it from the file that breaks it.
 */
export const TREE_READER_MODULES = [
  "src/lib/walk-scope.ts", "src/lib/tree-wide-guard.ts", "src/lib/guards/tree-wide-guard-org-side.ts", "src/lib/source-reading/source-text-reads.ts",
  "src/lib/source-reading/installed-tool-imports.ts", "src/packaging/gh-calls/scanned-files.ts", "src/packaging/tool-copy/tool-source.ts",
] as const;
/** The repository's own guard tests and their helpers: a module here that imports a tree-walking helper passes its reading on to the tests that import it (HEY-604). */
const WRAPPER_FOLDER = "src/packaging/";
const TEST_MODULE = /\.test\.(ts|mjs)$/;
/** The tracked-file list, or a tree-walking helper that is imported (the toolchain's by its package name too) or called. A string that only mentions one reads nothing. */
const NAMES_A_TREE_READ = /ls-files|\bwalkScope\b|(\bfrom|\bimport\s*\()\s*["'][^"'\n]*(walk-scope|tree-wide-guard)[\w-]*(\.ts)?["']/;
/**
 * What the tool loads by a path it builds, so that no import leads to it from the test that runs it: a plugin's entry, and the host units it lists. A change that is
 * one of these, or reaches one, keeps the wider rule: every test that lists any directory, which a test that loads plugins does (HEY-54).
 */
const LOADED_AT_RUN_TIME = /^(plugins\/[^/]+\/index\.ts|(plugins\/[^/]+\/)?host\/.+)$/;
/** A change to one of these can be the line a tree reader forbids: a source file, a test, a unit or a script, added, changed or deleted. */
const TREE_CONTENT_FILE = /\.(ts|tsx|mjs|js|in|sh)$/;

/**
 * The files the rstest config loads outside any test's imports (`globalSetup` and `setupFiles`). A test never imports them, so the graph does not reach them
 * from a test, and `check-changed-selection.test.ts` holds this list equal to the config's.
 */
export const RUNNER_SETUP_FILES: readonly string[] = ["src/test-host/private-temporary.ts", "src/test-host/program-front-setup.ts", "src/test-host/private-temporary-setup.ts", "src/test-host/offline-setup.ts", "src/test-host/test-host.ts", "src/test-host/test-host-setup.ts", "src/test-host/test-run-gh.ts", "src/test-host/test-spawn-limit.ts", "src/test-host/test-spawn-count-setup.ts", "src/test-host/tree-listing.ts", "src/test-host/tree-listing-setup.ts"];

const FALLBACK_RULES: ReadonlyArray<FallbackRule> = [
  { matches: (path) => path.startsWith("scripts/rstest/"), why: "the test runner's own files: every test runs through them" },
  { matches: (path) => RUNNER_SETUP_FILES.includes(path), why: "the runner loads it into every test's worker, and no test imports it" },
  { matches: (path) => path === "package.json" || path === "pnpm-lock.yaml", why: "the manifest and the lockfile decide what every test runs against" },
  { matches: (path) => /(^|\/)tsconfig[^/]*\.json$/.test(path) || /(^|\/)[^/]+\.config\.(ts|mjs|js|json)$/.test(path), why: "a config applies to every file" },
  { matches: (path) => /(^|\/)fixtures?\//.test(path), why: "a shared fixture: any test may copy or read it by a path it builds" },
  { matches: (path) => path.startsWith(".github/") || path === ".npmrc" || path === ".gitignore", why: "CI and repository settings: tests read the workflows and the tree" },
];

/**
 * The lint inputs whose change drops the lint cache and, with it, the narrow scope: the config, the data it reads, the manifest and the lockfile. The config reads
 * `blocking-calls.baseline.json` for the files its blocking-call ban leaves out (A11-433), so a file dropped from it is linted again although the file itself did not change.
 * ESLint reads `eslint-suppressions.json` for every file, so a change to it alone can fail a file that did not change (HEY-137).
 */
const LINT_FALLBACK_PATHS: ReadonlySet<string> = new Set(["eslint.config.ts", "eslint-suppressions.json", "blocking-calls.baseline.json", "test-spawns.baseline.json", "package.json", "pnpm-lock.yaml"]);

const isUnder = (path: string, roots: readonly string[]): boolean => roots.some((root) => path.startsWith(root));
const isNotReadByRootSuite = (path: string): boolean => NOT_READ_BY_ROOT_SUITE.some((pattern) => pattern.test(path));

/**
 * A changed path the suite may read at run time, so that something must account for it: a non-module file under the source or data roots.
 * Notes and the UI package are not that (nothing in the root suite reads them by a built path), so they select nothing and say so.
 * @param path the changed path, repo-relative
 */
const isOpaqueData = (path: string): boolean => !MODULE_FILE.test(path) && !isNotReadByRootSuite(path) && (isUnder(path, OPAQUE_ROOTS) || isUnderDataRoot(path));

/** A change to `path` can be the line a tree reader forbids. */
const isTreeContent = (path: string): boolean => TREE_CONTENT_FILE.test(path) && isUnder(path, OPAQUE_ROOTS);

/** Whether the tests that list its folder are all that listings say of `path`: a docs page, or a file the suite may read that no tree reader judges. */
const isFollowedIntoListings = (path: string): boolean => DOCS_PAGE.test(path) || (!isTreeContent(path) && !isNotReadByRootSuite(path));

const describeReach = (reach: Reach): string => {
  const [nearest, ...rest] = reach.via;
  if (reach.kind === "names") return rest.length === 0 ? `names the path of ${reach.changed} (changed)` : `imports ${nearest}, which leads to ${reach.changed} (changed), whose path it names`;
  return rest.length === 0 ? `imports ${reach.changed} (changed)` : `imports ${reach.changed} (changed) through ${reach.via.slice(0, -1).join(" -> ")}`;
};

/**
 * Select the tests that cover `changed` (repo-relative paths, deleted ones included). `testFiles` is every test file in the suite; a test that is itself in `changed`
 * is selected whatever it imports. With `oldTexts` (and the checkout's `root`) a changed module is followed by the declarations that differ (`declaration-graph.ts`); without, as a whole file.
 * The selection is meant to never miss a test that covers the change. A test is never selected by its name: it is selected when it is itself changed, is reached by a changed declaration or import, names a changed file's path, or reads the part of the tree that changed.
 * @param input what to select from
 * @param input.changed the changed paths, repo-relative, deleted ones included
 * @param input.testFiles every test file in the suite
 * @param input.importers the import graph of the tree
 * @param input.sources the text of each source file in the checkout
 * @param input.declarations the declarations to compare with, when a changed module is followed by declaration
 */
export function selectTests(input: SelectionInput): TestSelection {
  const fallbacks = fallbacksAmong(input.changed);
  if (fallbacks.length > 0) return { kind: "fallback", fallbacks };
  const followed = followChange(input);
  const tests = reachedTests(input, followed);
  addTreeReaders(tests, input, followed);
  const { readers, listed } = folderReaders(input, input.changed.filter(isFollowedIntoListings));
  addReaders(tests, readers);
  return judgeCoverage(input, { ...followed, listed }, tests);
}

function fallbacksAmong(changed: readonly string[]): Fallback[] {
  return changed.flatMap((path) => {
    const why = fallbackReasonFor(path);
    return why === null ? [] : { path, why };
  });
}

/**
 * What the change reaches. The data files are walked apart and merged under the rest, so that one takes no other file's credit for what both lead to.
 * @param input what the selection is made from
 * @param input.changed the changed paths
 * @param input.testFiles every test file in the suite
 * @param input.importers the import graph of the tree
 * @param input.sources the text of each source file in the checkout
 * @param input.declarations the declarations to compare with, when a changed module is followed by declaration
 */
function followChange({ changed, testFiles, importers, sources, declarations }: SelectionInput): Followed {
  const follow = { followNamers: (path: string) => !isNotReadByRootSuite(path) };
  const seeds = declarationSeeds(changed, sources, declarations);
  const builders = builtUsers(sources, unitsOfSource);
  const whole = withFolderNamers(withBuiltImporters(importers, builders), sources, changed);
  const reachFrom = (paths: readonly string[]): Map<string, Reach> => filesReaching(whole, sources, { changed: paths.filter((path) => !seeds.has(path)), ...follow });
  const reached = new Map([...reachFrom(changed.filter(isUnderDataRoot)), ...reachFrom(changed.filter((path) => !isUnderDataRoot(path)))]);
  const byDeclaration = declarations === undefined ? new Map<string, Origin>() : filesReachingDeclarations({ root: declarations.root, sources, importers, builders, seeds });
  const reachOf: ReachOf = (path, searched) => filesReaching(whole, searched, { changed: [path], ...follow });
  return { reached, byDeclaration, tested: testedData({ changed, testFiles, sources }, reachOf) };
}

function reachedTests({ changed, testFiles }: SelectionInput, { reached, byDeclaration }: Followed): SelectedTest[] {
  const suite = new Set(testFiles);
  const tests: SelectedTest[] = changed.filter((path) => suite.has(path)).map((file) => ({ file, why: "changed itself" }));
  const chosen = new Set(tests.map((test) => test.file));
  for (const file of testFiles) {
    const why = whyReached(reached.get(file), byDeclaration.get(file));
    if (why !== undefined && !chosen.has(file)) tests.push({ file, why });
  }
  return tests;
}

function addTreeReaders(tests: SelectedTest[], { changed, testFiles, importers, sources }: SelectionInput, { reached, byDeclaration }: Followed): void {
  const treeContent = changed.filter(isTreeContent);
  if (treeContent.length === 0) return;
  const touched = [...changed, ...reached.keys(), ...byDeclaration.keys()];
  addReaders(tests, treeReaders({ testFiles, importers, sources, touched, treeContent }));
}

function judgeCoverage({ changed, testFiles }: SelectionInput, { reached, byDeclaration, tested, listed }: Accounting, tests: SelectedTest[]): TestSelection {
  const reachedFrom = new Set(reached.values().map((reach) => reach.changed));
  const opaque = changed.filter((path) => isOpaqueData(path) && !isAccountedFor(path, { reachedFrom, tested, listed }));
  if (opaque.length > 0) {
    return { kind: "fallback", fallbacks: opaque.map((path) => ({ path, why: "no test imports or names it, and it is data the suite may read by a path it builds" })) };
  }
  for (const origin of byDeclaration.values()) reachedFrom.add(origin.changed);
  for (const path of tested) reachedFrom.add(path);
  const suite = new Set(testFiles);
  const unreached = changed.filter((path) => !suite.has(path) && !reachedFrom.has(path));
  return { kind: "selected", tests: tests.toSorted((a, b) => a.file.localeCompare(b.file)), unreached };
}

/** Whether `path` has its reader: under a data root a test that reaches or lists it, elsewhere any file that imports or names it, one of those `known` as `reachedFrom`. */
const isAccountedFor = (path: string, known: Known): boolean => (isUnderDataRoot(path) ? known.tested.has(path) || known.listed.has(path) : known.reachedFrom.has(path));

/** Add to `tests` those of `readers` that are not selected for another reason. */
function addReaders(tests: SelectedTest[], readers: ReadonlyArray<TreeReader>): void {
  const chosen = new Set(tests.map((test) => test.file));
  tests.push(...readers.filter((reader) => !chosen.has(reader.file)).map((reader) => ({ ...reader, readsTree: true as const })));
}

/** The modules of `changed` that can be followed by declaration, by the `declarations` to compare with, with what differs in each; `sources` is the checkout. */
function declarationSeeds(changed: readonly string[], sources: readonly SourceText[], declarations: Declarations | undefined): Map<string, ChangedDeclarations> {
  const seeds = new Map<string, ChangedDeclarations>();
  if (declarations === undefined) return seeds;
  const byPath = new Map(sources.map((source) => [source.path, source]));
  for (const path of changed) if (MODULE_FILE.test(path)) noteSeed(seeds, path, seedsOf(path, byPath.get(path), declarations));
  return seeds;
}

/** Keep `changes` of `path` in `seeds`, when the file can be followed by declaration. */
function noteSeed(seeds: Map<string, ChangedDeclarations>, path: string, changes: ChangedDeclarations | null): void {
  if (changes !== null) seeds.set(path, changes);
}

const whyReached = (reach: Reach | undefined, origin: Origin | undefined): string | undefined => {
  if (reach !== undefined) return describeReach(reach);
  return origin === undefined ? undefined : `reaches ${origin.name} in ${origin.changed} (changed)`;
};

/**
 * Why `path` makes the whole suite run, or null when the graph can judge it. A change the graph cannot follow -- a fixture every test copies, the runner's own files, a config, the manifest, the lockfile, the CI workflows -- falls back to the whole suite, and for the lint inputs the whole lint.
 * @param path the changed path, repo-relative
 */
export function fallbackReasonFor(path: string): string | null {
  return FALLBACK_RULES.find((rule) => rule.matches(path))?.why ?? null;
}

/**
 * The `testFiles` of `readers` that read the tree rather than import what they judge, with why: those that import a tree-walking helper or a wrapper of one, found in `importers` (every transitive
 * importer is most of the suite), and those of `sources` that read it themselves, where `treeContent` changed. A change that `touched` a file loaded at run time takes the wider rule.
 */
function treeReaders({ testFiles, importers, sources, touched, treeContent }: Readers): TreeReader[] {
  const readingModules = treeReadingModules(importers);
  const usesHelper = new Set(readingModules.flatMap((module) => importers.get(module) ?? []));
  const byPath = new Map(sources.map((source) => [source.path, source]));
  const wide = touched.some((path) => LOADED_AT_RUN_TIME.test(path));
  const reachOf = (file: string): TreeReach => {
    const source = byPath.get(file);
    return source === undefined ? [] : testReach(source, { wide, usesHelper: usesHelper.has(file), readingModules, sourceAt: (path) => byPath.get(path) });
  };
  return testFiles.flatMap((file) => whyRead(file, reachOf(file), treeContent));
}

/**
 * `TREE_READER_MODULES` and their wrappers: each non-test module under `src/packaging/` that imports one of them, or another wrapper, at any depth.
 * A wrapper elsewhere is not followed (`closure-scope-reading.ts` alone leads to hundreds of tests), and `check-changed-tree-wrappers.test.ts` refuses one nobody has judged.
 * @param importers the import graph of the tree
 */
export function treeReadingModules(importers: ImporterMap): string[] {
  const listed = new Set<string>(TREE_READER_MODULES);
  return [...withWrappers(listed, listed, importers)];
}

/** `known`, with every wrapper in `importers` of the modules `found` last. Only a module not yet known is walked from, so an import cycle ends. */
function withWrappers(known: ReadonlySet<string>, found: ReadonlySet<string>, importers: ImporterMap): ReadonlySet<string> {
  const next = new Set([...found].flatMap((module) => wrappersOf(module, importers))).difference(known);
  return next.size === 0 ? known : withWrappers(known.union(next), next, importers);
}

const wrappersOf = (module: string, importers: ImporterMap): string[] =>
  (importers.get(module) ?? []).filter((importer) => importer.startsWith(WRAPPER_FOLDER) && !TEST_MODULE.test(importer));

/** What the test `source` reads: by the `wide` rule when it applies, else its own reading, and what the helper it `usesHelper` reads, one of `readingModules`. `sourceAt` reads the files it imports from. */
function testReach(source: SourceText, { wide, usesHelper, readingModules, sourceAt }: TestReachInput): TreeReach {
  const own = wide && source.text.includes("readdirSync(") ? "tree" : treeReachOf(source, sourceAt);
  return usesHelper ? helperReach(source, own, readingModules) : own;
}

/** A helper, one of `readingModules`, reads the whole tree, unless it is one whose reads the calls of `source` name, which then add to its `own` reading. */
function helperReach(source: SourceText, own: TreeReach, readingModules: readonly string[]): TreeReach {
  const named = moduleSourcePlaces(source, readingModules);
  return named === null || own === "tree" ? "tree" : [...named, ...own];
}

/** Each source judged once: the answer is the file's and its imports', and `selection-bench.ts` asks for it on every module of the tree. */
const treeReaches = new WeakMap<SourceText, TreeReach>();

/** What the test file `source` reads of the tree itself: all of it when it names the tracked-file list or a tree-walking helper, else the repository directories it lists. `sourceAt` reads imports. */
function treeReachOf(source: SourceText, sourceAt: SourceAt): TreeReach {
  const reach = treeReaches.get(source) ?? (NAMES_A_TREE_READ.test(source.text) ? "tree" : listedPlaces(source, sourceAt));
  treeReaches.set(source, reach);
  return reach;
}

/** Whether the test file `source` reads any of the repository's tree itself; `sourceAt` reads the files it imports from. */
export function readsRepositoryTree(source: SourceText, sourceAt: SourceAt = () => undefined): boolean {
  const reach = treeReachOf(source, sourceAt);
  return reach === "tree" || reach.length > 0;
}

/** Keep exactly the tests the root suite's `include` globs run (`SUITE_TEST_FILES`): a `.test.tsx`, or a `plugins/**\/*.test.mjs`, is not one, because no suite would run it.
 * @param paths the repo-relative paths to filter
 */
export const suiteTestFiles = (paths: readonly string[]): string[] =>
  paths.filter((path) => SUITE_TEST_FILES.some(({ root, suffix }) => path.startsWith(root) && path.endsWith(suffix)));

/**
 * `existing` is the set of paths still on disk: a deleted file has nothing to lint.
 * @param changed the changed paths, repo-relative
 * @param existing the paths still on disk
 */
export function selectLintScope(changed: readonly string[], existing: ReadonlySet<string>): LintScope {
  const fallbacks = changed
    .filter((path) => LINT_FALLBACK_PATHS.has(path))
    .map((path) => ({ path, why: "it is an input of the lint cache and of every rule's result" }));
  if (fallbacks.length > 0) return { kind: "fallback", fallbacks };
  const files = changed.filter((path) => existing.has(path) && LINTED_FILE.test(path) && isUnder(path, LINTED_ROOTS) && !isUnder(path, IGNORED_FOR_LINT));
  return { kind: "files", files };
}
