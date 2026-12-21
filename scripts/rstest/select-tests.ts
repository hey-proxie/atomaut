// module: which checks cover a change -- the test files, and the lint scope -- for `npm run check:changed` (A11-307)
//
// THE SELECTION IS MEANT TO NEVER MISS A TEST THAT COVERS THE CHANGE, and where it cannot know, it says so and runs everything. A test is selected when it
// is itself changed, imports a changed file directly or through the import graph, or names a changed file's path (`import-graph.ts`), or reads the source tree when a source file changed (`readsRepositoryTree`). It is never selected by its name.
// A change the graph cannot follow -- a fixture every test copies, the runner's own files, a config, the manifest, the lockfile, the CI workflows -- FALLS BACK:
// the whole suite (and, for the lint inputs, the whole lint) runs. Each fallback names the path and the reason, so the output says why it ran what it ran.
//
// CI RUNS EVERY SUITE ON EVERY PUSH, AND REMAINS THE GATE (`.github/workflows/ci.yml` is not changed by this). This file only decides what a worker runs while it works.
import { filesReaching, type ImporterMap, type Reach, type SourceText } from "./import-graph.ts";
import { listsRepositoryPath } from "./repository-listings.ts";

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
/** Paths no test in the root suite reads by a path it builds: notes, changesets, and the UI package (which has its own `pnpm ui:test`). A change that is only these selects no test. */
const NOT_READ_BY_ROOT_SUITE = [/^\.changeset\//, /^\.acceptance\//, /^docs\//, /^CHANGELOG\.md$/, /^LICENSE$/, /^README\.md$/, /^AGENTS\.md$/, /^CLAUDE\.md$/, /^ui\//];

/**
 * The modules that walk the source tree for the tests that pin it (what a file may spawn, call or import). A test that reaches one of them, and a test that lists a directory of the
 * repository or the tracked files itself (`readsRepositoryTree`), is a TREE READER: it names no file it forbids, so no import leads to it from the file that breaks it.
 */
export const TREE_READER_MODULES = [
  "src/lib/walk-scope.ts", "src/lib/tree-wide-guard.ts", "src/lib/tree-wide-guard-org-side.ts", "src/lib/source-text-reads.ts",
  "src/lib/spawn-census.ts", "src/lib/installed-tool-imports.ts", "src/packaging/gh-call-inventory.ts",
] as const;
const NAMES_A_TREE_READ = /ls-files|walkScope|walk-scope|tree-wide-guard/;
/**
 * What the tool loads by a path it builds, so that no import leads to it from the test that runs it: a plugin's entry, a decision class, and the host units it lists. A change that is
 * one of these, or reaches one, keeps the wider rule: every test that lists any directory, which a test that loads plugins does (HEY-54).
 */
const LOADED_AT_RUN_TIME = /^(plugins\/[^/]+\/index\.ts|src\/decision-run\/classes\/.+|(plugins\/[^/]+\/)?host\/.+)$/;
/** A change to one of these can be the line a tree reader forbids: a source file, a test, a unit or a script, added, changed or deleted. */
const TREE_CONTENT_FILE = /\.(ts|tsx|mjs|js|in|sh)$/;

/** One reason the whole suite runs: the changed path, and why the import graph cannot judge it. */
export interface Fallback { path: string; why: string }

/**
 * The files the rstest config loads outside any test's imports (`globalSetup` and `setupFiles`). A test never imports them, so the graph does not reach them
 * from a test, and `check-changed-selection.test.ts` holds this list equal to the config's.
 */
export const RUNNER_SETUP_FILES = ["src/private-tmp.ts", "src/private-tmp-setup.ts", "src/offline-setup.ts", "src/test-host.ts", "src/test-host-setup.ts", "src/test-run-gh.ts"] as const;

const FALLBACK_RULES: ReadonlyArray<{ matches: (path: string) => boolean; why: string }> = [
  { matches: (path) => path.startsWith("scripts/rstest/"), why: "the test runner's own files: every test runs through them" },
  { matches: (path) => RUNNER_SETUP_FILES.some((setup) => setup === path), why: "the runner loads it into every test's worker, and no test imports it" },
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
const LINT_FALLBACK_PATHS = ["eslint.config.ts", "eslint-suppressions.json", "blocking-calls.baseline.json", "package.json", "pnpm-lock.yaml"] as const;

const isUnder = (path: string, roots: readonly string[]): boolean => roots.some((root) => path.startsWith(root));
const isNotReadByRootSuite = (path: string): boolean => NOT_READ_BY_ROOT_SUITE.some((pattern) => pattern.test(path));

/**
 * A changed path no import and no test naming it can account for, and that the suite may still read at run time: a non-module file under the source roots.
 * Notes and the UI package are not that (nothing in the root suite reads them by a built path), so they select nothing and say so.
 */
const isOpaqueData = (path: string): boolean => !MODULE_FILE.test(path) && !isNotReadByRootSuite(path) && isUnder(path, OPAQUE_ROOTS);

/** One selected test, with the reason a reader can check. `readsTree` is set when the tree-reader rule alone chose it. */
export interface SelectedTest { file: string; why: string; readsTree?: true }

/** The test files that cover the change, or the reasons the whole suite must run. */
export type TestSelection =
  | { kind: "fallback"; fallbacks: Fallback[] }
  | { kind: "selected"; tests: SelectedTest[]; unreached: string[] };

const describeReach = (reach: Reach): string => {
  const [nearest, ...rest] = reach.via;
  if (reach.kind === "names") return rest.length === 0 ? `names the path of ${reach.changed} (changed)` : `imports ${nearest}, which leads to ${reach.changed} (changed), whose path it names`;
  return rest.length === 0 ? `imports ${reach.changed} (changed)` : `imports ${reach.changed} (changed) through ${reach.via.slice(0, -1).join(" -> ")}`;
};

/**
 * Select the tests that cover `changed` (repo-relative paths, deleted ones included). `testFiles` is every test file in the suite; a test that is itself in `changed`
 * is selected whatever it imports.
 */
export function selectTests(args: { changed: readonly string[]; testFiles: readonly string[]; importers: ImporterMap; sources: readonly SourceText[] }): TestSelection {
  const { changed, testFiles, importers, sources } = args;
  const fallbacks = changed.flatMap((path) => {
    const why = fallbackReasonFor(path);
    return why === null ? [] : [{ path, why }];
  });
  if (fallbacks.length > 0) return { kind: "fallback", fallbacks };

  const suite = new Set(testFiles);
  const reached = filesReaching(importers, sources, changed, { followNamers: (path) => !isNotReadByRootSuite(path) });
  const tests: SelectedTest[] = changed.filter((path) => suite.has(path)).map((file) => ({ file, why: "changed itself" }));
  const chosen = new Set(tests.map((test) => test.file));
  for (const file of testFiles) {
    const reach = reached.get(file);
    if (reach !== undefined && !chosen.has(file)) tests.push({ file, why: describeReach(reach) });
  }
  const treeContentChanged = changed.find((path) => TREE_CONTENT_FILE.test(path) && isUnder(path, OPAQUE_ROOTS));
  if (treeContentChanged !== undefined) {
    treeReaders(testFiles, importers, selfReadersFor([...changed, ...reached.keys()], suite, sources)).forEach((file) => {
      if (!chosen.has(file) && !tests.some((test) => test.file === file)) tests.push({ file, why: `reads the whole tree, and ${treeContentChanged} changed`, readsTree: true });
    });
  }
  const reachedFrom = new Set([...reached.values()].map((reach) => reach.changed));
  const opaque = changed.filter((path) => isOpaqueData(path) && !reachedFrom.has(path));
  if (opaque.length > 0) {
    return { kind: "fallback", fallbacks: opaque.map((path) => ({ path, why: "no test imports or names it, and it is data the suite may read by a path it builds" })) };
  }
  const unreached = changed.filter((path) => !suite.has(path) && !reachedFrom.has(path));
  return { kind: "selected", tests: tests.sort((a, b) => a.file.localeCompare(b.file)), unreached };
}

/** Why `path` makes the whole suite run, or null when the graph can judge it. */
export function fallbackReasonFor(path: string): string | null {
  return FALLBACK_RULES.find((rule) => rule.matches(path))?.why ?? null;
}

/**
 * The `testFiles` that read the tree rather than import what they judge: those that import a tree-walking helper directly, found in `importers` (a transitive importer is most of the suite),
 * and those of `selfReaders`, which read it themselves.
 */
function treeReaders(testFiles: readonly string[], importers: ImporterMap, selfReaders: readonly SourceText[]): string[] {
  const usesHelper = new Set(TREE_READER_MODULES.flatMap((module) => importers.get(module) ?? []));
  const readsTreeItself = new Set(selfReaders.map((source) => source.path));
  return testFiles.filter((file) => usesHelper.has(file) || readsTreeItself.has(file));
}

/**
 * The test files among `sources` that read the tree themselves, under the rule for a change whose `touched` files are the changed ones and all that reach them: the wider one when any
 * of them is loaded at run time. `suite` holds the test files.
 */
function selfReadersFor(touched: readonly string[], suite: ReadonlySet<string>, sources: readonly SourceText[]): SourceText[] {
  const reads = touched.some((path) => LOADED_AT_RUN_TIME.test(path)) ? listsAnyDirectory : readsRepositoryTree;
  return sources.filter((source) => suite.has(source.path) && reads(source));
}

/** Each source judged once: the answer is the file's alone, and `selection-bench.ts` asks for it on every module of the tree. */
const treeReadVerdicts = new WeakMap<SourceText, boolean>();

/** Whether the test file `source` reads the repository's tree itself: it names the tracked-file list or a tree-walking helper, or it lists a directory of the repository (not one it made). */
export function readsRepositoryTree(source: SourceText): boolean {
  const verdict = treeReadVerdicts.get(source) ?? (NAMES_A_TREE_READ.test(source.text) || listsRepositoryPath(source));
  treeReadVerdicts.set(source, verdict);
  return verdict;
}

/** The wider rule for what is loaded at run time: the test file `source` reads the tree, or lists any directory at all, its own temporary one included. */
const listsAnyDirectory = (source: SourceText): boolean => source.text.includes("readdirSync(") || readsRepositoryTree(source);

/** Keep exactly the tests the root suite's `include` globs run (`SUITE_TEST_FILES`): a `.test.tsx`, or a `plugins/**\/*.test.mjs`, is not one, because no suite would run it. */
export const suiteTestFiles = (paths: readonly string[]): string[] =>
  paths.filter((path) => SUITE_TEST_FILES.some(({ root, suffix }) => path.startsWith(root) && path.endsWith(suffix)));

/** The lint scope: the changed files ESLint has a config for, or the whole tree when a lint input changed. */
export type LintScope = { kind: "fallback"; fallbacks: Fallback[] } | { kind: "files"; files: string[] };

/** `existing` is the set of paths still on disk: a deleted file has nothing to lint. */
export function selectLintScope(changed: readonly string[], existing: ReadonlySet<string>): LintScope {
  const fallbacks = changed
    .filter((path) => LINT_FALLBACK_PATHS.some((input) => input === path))
    .map((path) => ({ path, why: "it is an input of the lint cache and of every rule's result" }));
  if (fallbacks.length > 0) return { kind: "fallback", fallbacks };
  const files = changed.filter((path) => existing.has(path) && LINTED_FILE.test(path) && isUnder(path, LINTED_ROOTS) && !isUnder(path, IGNORED_FOR_LINT));
  return { kind: "files", files };
}
