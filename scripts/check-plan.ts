/**
 * WHAT `npm run check:changed` RUNS IS DECIDED IN THIS PROCESS, WHICH THEN ENDS (HEY-389). `node scripts/check-plan.ts <checkout> [--base <ref>] [--fresh]` writes the {@link CheckPlan} to stdout as one JSON
 * document, so nothing else here may print there; `check-changed.ts` starts it and reads that.
 *
 * Choosing reads the whole source tree, builds its import graph and parses TypeScript, and left `check-changed.ts` at 1.3 to 1.6 GB resident while it only waited for the tests, inside the memory limit they run
 * under. Letting go of the graph does not help: the heap fell to 22 MB under forced collections and the resident size stayed at 1.6 GB, because V8 keeps the pages. Only a process that ends gives them back.
 * So `check-changed.ts` must not import this module or anything that loads TypeScript, except for types.
 *
 * @module
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { sandboxGitEnv } from "../src/lib/git-env.ts";
import { isEntryScript } from "./lint-cache.ts";
import { planReuse } from "./plan-reuse.ts";
import { buildImporterMap, type ImporterMap, loadSources, type SourceText } from "./rstest/import-graph.ts";
import { type LintScope, selectLintScope, selectTests, suiteTestFiles, type TestSelection } from "./rstest/select-tests.ts";
import { hashFiles, readRecord, type ReusePlan } from "./test-reuse.ts";

const SOURCE_FILE = /\.(ts|tsx|mjs|js)$/;
const GRAPH_ROOTS = ["src/", "plugins/", "scripts/"] as const;
const DEFAULT_BRANCHES = ["origin/main", "main"] as const;

/** Everything one run decided before it ran anything. */
export interface CheckPlan { base: string; changed: string[]; lint: LintScope; tests: TestSelection; suite: number; reuse?: ReusePlan }

/** The CLI: writes the plan for the checkout `argv` names first, with its `--base` and `--fresh`, as `check-changed.ts` asks for it. */
function main(argv: string[]): void {
  const { values, positionals: [root] } = parseArgs({ args: argv, options: { base: { type: "string" }, fresh: { type: "boolean", default: false } }, allowPositionals: true });
  process.stdout.write(JSON.stringify(planWithReuse(root, mergeBaseOf(root, values.base), { fresh: values.fresh })));
}

/**
 * The plan for the change in the checkout at `root` since `base`, with what it may skip: the selected tests that passed in the last finished run of this checkout and that nothing since reaches
 * (`test-reuse.ts`). `options` says whether the run is `fresh`, which skips none.
 */
export function planWithReuse(root: string, base: string, options: { fresh: boolean }): CheckPlan {
  const tree = readTree(root);
  const plan = planChecksIn(tree, base, changedSince(root, base));
  const reuse = planReuse({ selection: plan.tests, tree, record: readRecord(root), hashes: hashFiles(root, tree.present), fresh: options.fresh, env: process.env, node: process.version });
  return { ...plan, reuse };
}

/** The merge base of `head` in the checkout at `root` with the default branch (`origin/main`, else `main`), or with `base` when the caller names one. */
export function mergeBaseOf(root: string, base?: string, head = "HEAD"): string {
  const candidates = base === undefined ? DEFAULT_BRANCHES : [base];
  for (const candidate of candidates) {
    const result = spawnSync("git", ["merge-base", head, candidate], { cwd: root, env: sandboxGitEnv(), encoding: "utf8" });
    if (result.status === 0) return result.stdout.trim();
  }
  throw new Error(`no merge base: none of ${candidates.join(", ")} is a commit here. Pass --base <ref>.`);
}

/** `git` in `root` with `args`, its output; a failure throws with what `git` said. */
export const git = (root: string, args: readonly string[]): string => {
  const result = spawnSync("git", args, { cwd: root, env: sandboxGitEnv(), encoding: "utf8" });
  if (result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr.trim()}`);
  return result.stdout;
};
const lines = (text: string): string[] => text.split("\n").filter(Boolean);

/** Decide what to run for `changed` (repo-relative) since `base` in the repository at `root`. */
export function planChecks(root: string, base: string, changed: string[]): CheckPlan {
  return planChecksIn(readTree(root), base, changed);
}

/**
 * Decide what to run over a `tree` that has been read for the `changed` paths since `base`. The tree's `newTexts`, when given, stands for what they held afterwards.
 * The tests are every test file that reaches a changed declaration, names a changed file's path, or is itself changed, and the tests that read the changed part of the tree, never tests matched by name.
 * A change the import graph cannot judge falls back to the whole suite and the whole lint, and the output says which path did it.
 * @param tree what the selection reads of the checkout
 * @param base the commit the change is measured from
 * @param changed the changed paths, relative to the repository
 */
export function planChecksIn(tree: Tree, base: string, changed: string[]): CheckPlan {
  const { present, testFiles, sources, importers } = tree;
  const tests = selectTests({ changed, testFiles, importers, sources, declarations: { root: tree.root, oldTexts: textsAt(tree.root, base, changed), newTexts: tree.newTexts } });
  return { base, changed, lint: lintScopeFor(changed, new Set(present), tests), tests, suite: testFiles.length };
}

/** What a selection reads of the checkout: the files on disk, the suite among them, and the import graph. */
export interface Tree { root: string; newTexts?: ReadonlyMap<string, string | null>; present: string[]; testFiles: string[]; sources: SourceText[]; importers: ImporterMap }

/** Read the checkout at `root`. `git ls-files` still lists a tracked file deleted in the working tree, and that one is left out: there is nothing to run or lint. */
export function readTree(root: string): Tree {
  const present = lines(git(root, ["ls-files", "--cached", "--others", "--exclude-standard"])).filter((path) => existsSync(join(root, path)));
  const sources = loadSources(root, present.filter((path) => SOURCE_FILE.test(path) && GRAPH_ROOTS.some((dir) => path.startsWith(dir))));
  return { root, present, testFiles: suiteTestFiles(present), sources, importers: buildImporterMap(root, sources) };
}

/** What each of the `changed` modules of the checkout at `root` held at `base`: null for one that was not there. */
export function textsAt(root: string, base: string, changed: readonly string[]): Map<string, string | null> {
  const modules = changed.filter((path) => SOURCE_FILE.test(path));
  if (modules.length === 0) return new Map();
  const there = new Set(lines(git(root, ["ls-tree", "-r", "--name-only", base, "--", ...modules])));
  return new Map(modules.map((path) => [path, there.has(path) ? git(root, ["show", `${base}:${path}`]) : null]));
}

/** The lint scope: those of the `changed` files that are `present`, or the whole tree when a lint input changed or the selected `tests` fell back (a whole-tree lint with a warm cache re-lints only what changed). */
function lintScopeFor(changed: string[], present: ReadonlySet<string>, tests: TestSelection): LintScope {
  const scope = selectLintScope(changed, present);
  return scope.kind === "files" && tests.kind === "fallback" ? { kind: "fallback", fallbacks: tests.fallbacks } : scope;
}

/** Every path of the checkout at `root` changed since `base`: committed, staged and unstaged (a rename counts both sides), plus untracked files. Sorted, once each. */
export function changedSince(root: string, base: string): string[] {
  const tracked = lines(git(root, ["diff", "--name-only", "--no-renames", base]));
  const untracked = lines(git(root, ["ls-files", "--others", "--exclude-standard"]));
  return [...new Set([...tracked, ...untracked])].sort();
}

if (isEntryScript(import.meta.url)) main(process.argv.slice(2));
