/**
 * This repository's layout check (HEY-208): the toolchain's `layout-check` (ADR 0043 Decision 7), except that a root `pnpm-workspace.yaml` listing only the root is settings only.
 *
 * pnpm 12 reads `minimumReleaseAgeExclude` from `pnpm-workspace.yaml` and nowhere else in a repository, so this single-package repository keeps that file for its settings. The toolchain's check fails
 * a file with no `packages:` list, and `packages: []` makes changesets read a monorepo of no packages, so the file lists `.`. The toolchain would read that as `workspace-of-one`; this check leaves
 * the file out of the tree it hands over when its patterns are the root alone. A file that lists any other directory is handed over as it is, so a workspace of one NON-root package still fails.
 *
 * Run it as `node src/project/layout-check.ts` (exit 0 clean, 1 a layout failure, 2 unreadable), as `ci.yml`'s `typecheck` job does.
 */
import { pathToFileURL } from "node:url";
import { checkLayoutTree, readLayoutTree, workspacePatternsOf, type LayoutResult, type LayoutTree } from "@hey-proxie/toolchain/layout-check";
import type { LineSink } from "./layout-check.types.ts";

const WORKSPACE_FILE = "pnpm-workspace.yaml";
const ROOT_PATTERNS = new Set([".", "./"]);
const EXIT = { ok: 0, layout: 1, unreadable: 2 } as const;

/**
 * Check the repository at `root`, saying the result as the toolchain's command does.
 * @param root the repository's folder
 * @param say where a line goes
 * @returns the exit code: 0 clean, 1 a layout failure, 2 unreadable
 */
export function main(root: string, say: LineSink = console.log): number {
  const result = resultOf(root);
  if (typeof result === "string") return reportUnreadable(say, `layout-check: cannot read ${root}: ${result}`);
  if (result.fileCount === 0) return reportUnreadable(say, result.message);
  return result.ok ? reportClean(say, root, result) : reportProblems(say, result);
}

/** The result for the repository at `root`, or why it could not be read. */
function resultOf(root: string): LayoutResult | string {
  try {
    return checkLayout(readLayoutTree(root));
  } catch (error) {
    return Error.isError(error) ? error.message : String(error);
  }
}

/**
 * The toolchain's layout check over `tree`, without a root workspace file that holds settings only.
 * @param tree the repository's files, as the toolchain reads them
 * @returns the toolchain's result
 */
export function checkLayout(tree: LayoutTree): LayoutResult {
  const file = tree[WORKSPACE_FILE];
  const others = Object.fromEntries(Object.entries(tree).filter(([name]) => name !== WORKSPACE_FILE));
  return checkLayoutTree(file === undefined || !isSettingsOnlyWorkspace(tree) ? tree : others);
}

/**
 * Whether the root `pnpm-workspace.yaml` of `tree` lists the root and nothing else, which makes it a file of settings.
 * @param tree the repository's files, as the toolchain reads them
 */
export function isSettingsOnlyWorkspace(tree: LayoutTree): boolean {
  const patterns = Object.hasOwn(tree, WORKSPACE_FILE) ? workspacePatternsOf(tree[WORKSPACE_FILE]) : [];
  return patterns.length > 0 && patterns.every((pattern) => ROOT_PATTERNS.has(pattern));
}

/**
 * Say the clean result of the check over `root`, and give its exit code.
 * @param say where a line goes
 * @param root the repository's folder
 * @param result the clean result
 */
function reportClean(say: LineSink, root: string, result: LayoutResult): number {
  say(`layout-check: ok (${result.fileCount} files read under ${root})`);
  return EXIT.ok;
}

/**
 * Say each problem of `result`, and give the exit code for a layout failure.
 * @param say where a line goes
 * @param result the failed result
 */
function reportProblems(say: LineSink, result: LayoutResult): number {
  for (const problem of result.problems) say(`layout-check: FAIL [${problem.check}] ${problem.path}: ${problem.message}`);
  return EXIT.layout;
}

/**
 * Say why the tree could not be read, and give the exit code for it.
 * @param say where a line goes
 * @param message why it could not be read
 */
function reportUnreadable(say: LineSink, message: string): number {
  say(message);
  return EXIT.unreadable;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) process.exitCode = main(process.argv[2] ?? process.cwd());
