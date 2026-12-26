#!/usr/bin/env node
/**
 * COPIED FROM `packages/guards/src/changed-files.ts` at cd4bdb7dc (#2658, child 3g of #69; ADR 0040, decision 4): the tool's own copy, so `agent-org` imports nothing outside its package. The product keeps its original and the two can drift, with no cross-repository pin: `agent-org-outward-edges.test.ts` compares them.
 * CHANGED FROM THE ORIGINAL, 45 NAMED LINES: its one sibling import, which was `../../worker-fleet/src/cli-flags.ts` and is now the tool's own copy beside it, and the CLI half's lines, now in `printChangedFiles` and `refuseRangeFlags` (A11-524); its comments, which this repository's lint wants in blocks on declarations.
 * ==== end of copy header ====
 */
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: list the paths a range changed, BOTH SIDES OF A RENAME

/**
 * Imports only `node:` built-ins and relative modules, never a package specifier: this file is reachable from a pre-install entry, where a package specifier fails before `npm ci` finishes. `pre-install-import-graph.test.ts` checks the relative imports for it.
 * The entry guard at the bottom resolves argv[1] with realpathSync, or a mistyped flag is ignored through a symlink.
 */
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

import { sandboxGitEnvironment } from "./git-environment.ts";
import { refuseUnknownFlags } from "./cli-flags.ts";
import type { ChangedFilesOptions } from "./changed-files.types.ts";

/**
 * The CLI half, for the workflow steps that cannot import this module: it prints one path per line.
 * @param argv the command line after the script name
 */
function printChangedFiles(argv: string[]): void {
  const at = argv.indexOf("--");
  const ranges = at === -1 ? argv : argv.slice(0, at);
  refuseRangeFlags(ranges);
  if (argv.length === 0) {
    console.error("usage: node packages/guards/src/changed-files.ts <range...> [-- <pathspec...>]");
    process.exit(2);
  }
  console.log(changedFiles(ranges, { pathspec: at === -1 ? [] : argv.slice(at + 1) }).join("\n"));
}

/**
 * This command takes no flags of its own: the range before `--` is positional and never starts with a dash, and what comes after `--` is a git pathspec, not this wrapper's to validate.
 * @param ranges the arguments before `--`
 */
function refuseRangeFlags(ranges: string[]): void {
  refuseUnknownFlags([], {
    entry: import.meta.url,
    argv: ranges,
    command: "node packages/guards/src/changed-files.ts",
  });
}

/**
 * The paths a range changed, repo-relative, with the source side of every rename included.
 * `--no-renames` is passed because git's default rename detection lists only where a file went, so a lane check missed a file moved out of its lane. The range is taken verbatim and only the flag and the sandboxed environment are added, so each caller keeps its own semantics.
 * @param range the range as its caller spells it, e.g. `["origin/main...HEAD"]` or `["a", "b"]`
 * @param options the options object; its fields follow
 * @param options.repoRoot the directory git runs in; the current one by default
 * @param options.pathspec the paths to narrow to, given after `--`; all paths by default
 */
export function changedFiles(range: string[], { repoRoot: repositoryRoot = process.cwd(), pathspec = [] }: ChangedFilesOptions = {}): string[] {
  const arguments_ = ["diff", "--name-only", "--no-renames", ...range,
    ...(pathspec.length > 0 ? ["--", ...pathspec] : [])];
  return execFileSync("git", arguments_, { cwd: repositoryRoot, env: sandboxGitEnvironment(), encoding: "utf8" })
    .split("\n").filter(Boolean);
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  printChangedFiles(process.argv.slice(2));
}
