/**
 * Which files the claim verdict is computed from, derived from the entry's own imports.
 * A leaf, like the guard that calls it: `node:` builtins and local leaves only.
 */

import { dirname, join, relative, sep } from "node:path";

import { localImports } from "../../lib/local-import-closure.ts";
import type { ImportsReader, RuleClosureOptions } from "./rule-files.types.ts";

/**
 * The derivation reads this checkout's closure walker, and a stale checkout's walker is stale too, so the rule directory is unioned in: it is derived from the entry's path and cannot go stale with the tree. Neither alone holds: a rule module outside the directory is invisible to the prefix and obvious to the closure.
 * @param entry absolute path to `row-claim.ts`
 * @param repositoryRoot the repository root the pathspec is made relative to
 * @param dependencies the closure's reader, injectable for a test
 * @param dependencies.imports a file's local imports, as the closure walks them
 */
export function rulePathspec(entry: string, repositoryRoot: string, dependencies?: RuleClosureOptions): string[] {
  return [...new Set([...ruleFiles(entry, repositoryRoot, dependencies), ruleDirectoryOf(entry, repositoryRoot)])].toSorted((a, b) => (a < b ? -1 : Number(a > b)));
}

/**
 * Where the rule modules live, repo-relative with a trailing slash: the `row-claim/` directory BESIDE `entry`. It is derived from the entry's own path, never typed, because a typed layout names a directory that does not exist in the standalone checkout, and a pathspec that matches nothing reads as zero commits behind.
 * @param entry absolute path to `row-claim.ts`
 * @param repositoryRoot the repository root the path is made relative to
 */
export function ruleDirectoryOf(entry: string, repositoryRoot: string): string {
  return `${relative(repositoryRoot, join(dirname(entry), "row-claim")).split(sep).join("/")}/`;
}

/**
 * The files this tool's VERDICT is computed from, repo-relative and sorted. It is derived, never typed, so a rule module added tomorrow is covered without anyone remembering to list it.
 *
 * Derived from `entry`'s own local-import closure and narrowed to the `row-claim/` directory beside it plus the entry
 * itself and the `row-claim-program.ts` it starts. Narrowed, because the closure also reaches the tool's own dependencies, whose movement says nothing about whether the rule changed.
 * @param entry absolute path to `row-claim.ts`
 * @param repositoryRoot the repository root the verdict's files are made relative to
 * @param dependencies the closure's reader, injectable for a test that drives the stale walker case
 * @param dependencies.imports a file's local imports, as the closure walks them
 */
export function ruleFiles(entry: string, repositoryRoot: string, dependencies?: RuleClosureOptions): string[] {
  const imports = dependencies?.imports ?? localImports;
  const entryFiles = new Set([entry, entry.replace(/\.ts$/, "-program.ts")].map((file) => relative(repositoryRoot, file)));
  return [...walkLocalImports(entry, imports)]
    .map((file) => relative(repositoryRoot, file))
    .filter((relativePath) => relativePath.startsWith(ruleDirectoryOf(entry, repositoryRoot)) || entryFiles.has(relativePath))
    .toSorted((a, b) => (a < b ? -1 : Number(a > b)));
}

function walkLocalImports(entry: string, imports: ImportsReader): Set<string> {
  const seen = new Set<string>();
  const visit = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const next of imports(file)) visit(next);
  };
  visit(entry);
  return seen;
}
