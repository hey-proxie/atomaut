#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: compare main's before/after state on a merge and refuse one that silently deletes prior work
/**
 * Nothing reverts a merge: the org fixes forward, so the remedy for a refusal is a new pull request, never `git revert`.
 * This runs as a step inside `trunk.yml`'s `trunkGate` job, never a separate one, and a refusal fails that job, which is what fires `trunkRecheck` and the gate's `trunk-red` cause.
 */
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { refuseUnknownFlags, flagValue } from "../lib/cli-flags.ts";
import { sandboxGitEnvironment } from "../lib/git-environment.ts";
import type { DeletionEvidence, GuardGit, MergeParents } from "./trunk-revert-guard.types.ts";

export type { GuardGit } from "./trunk-revert-guard.types.ts";

/**
 * Exit codes are the contract: a lookup that failed exits 2 and is inconclusive, never a pass.
 */
export const EXIT = { PASS: 0, REFUSE: 1, CANNOT_ASK: 2 };

const liveGit: GuardGit = { fetchOrigin: () => void execFileSync("git", ["fetch", "origin", "--quiet"], { stdio: "pipe", env: sandboxGitEnvironment() }), git };

/**
 * The fetch runs right before the diff, not only at checkout: a stale local `origin/main` once made a legitimate file read as an unexplained deletion.
 * Every way out is `process.exit`.
 * @param repository what answers for the checkout
 * @param argv the command line, as `process.argv`
 */
export function main(repository: GuardGit = liveGit, argv: string[] = process.argv): void {
  refuseUnknownFlags(["--merge"], { entry: import.meta.url, command: "node packages/agent-org/src/trunk/trunk-revert-guard.ts" });

  const merge = mergeFlagOrExit(argv);
  fetchOriginOrExit(repository);
  const parents = mergeParentsOrExit(merge, repository);
  if (!parents) passNotAMerge(merge);

  const deleted = deletedPathsOrExit(parents.p1, merge, repository);
  if (deleted.length === 0) passNoDeletions(merge);

  const unexplained = unexplainedOnBranch(parents, deleted, repository);
  if (unexplained.length === 0) passExplained(merge, deleted.length);
  refuseUnexplained(merge, unexplained);
}

function unexplainedOnBranch(parents: MergeParents, deleted: string[], repository: GuardGit): string[] {
  const touched = branchTouchedPaths(parents.p1, parents.p2, { paths: deleted, git_: repository.git });
  return unexplainedDeletions({ deletedPaths: deleted, branchTouchedPaths: touched });
}

function mergeFlagOrExit(argv: string[]): string {
  const merge = flagValue(argv, "merge");
  if (!merge) {
    console.error("CANNOT ASK: need --merge=<sha>.\n  node packages/agent-org/src/trunk/trunk-revert-guard.ts --merge=<sha>");
    process.exit(EXIT.CANNOT_ASK);
  }
  return merge;
}

function fetchOriginOrExit(repository: GuardGit) {
  try {
    repository.fetchOrigin();
  } catch (error) {
    console.error(`CANNOT ASK: git fetch origin failed -- ${Error.isError(error) ? error.message : error}`);
    process.exit(EXIT.CANNOT_ASK);
  }
}

function mergeParentsOrExit(merge: string, repository: GuardGit): MergeParents | null {
  try {
    return mergeParents(merge, repository.git);
  } catch (error) {
    console.error(`CANNOT ASK: resolving ${merge}'s parents failed -- `
      + `${Error.isError(error) ? error.message : error}`);
    process.exit(EXIT.CANNOT_ASK);
  }
}

function deletedPathsOrExit(p1: string, merge: string, repository: GuardGit): string[] {
  try {
    return deletedPaths(p1, merge, repository.git);
  } catch (error) {
    console.error(`CANNOT ASK: diffing ${p1}..${merge} failed -- `
      + `${Error.isError(error) ? error.message : error}`);
    process.exit(EXIT.CANNOT_ASK);
  }
}

function passNotAMerge(merge: string): never {
  console.log(`TRUNK-REVERT-GUARD: ${merge} is not a two-parent merge commit -- nothing to check `
    + "(this guard is about CONFLICT RESOLUTION, which only a merge can have).");
  process.exit(EXIT.PASS);
}

function passNoDeletions(merge: string): never {
  console.log(`TRUNK-REVERT-GUARD: ${merge} deletes nothing relative to its first parent -- PASS. `
    + "(Content reverts without deletion are out of scope for this check -- see the script's own header.)");
  process.exit(EXIT.PASS);
}

function passExplained(merge: string, deletedCount: number): never {
  console.log(`TRUNK-REVERT-GUARD: ${merge} deletes ${deletedCount} path(s), and every one is `
    + "explained by a real commit on the branch that touched it -- PASS.");
  process.exit(EXIT.PASS);
}

function refuseUnexplained(merge: string, unexplained: string[]): never {
  console.error(`TRUNK-REVERT-GUARD: REFUSING ${merge} -- ${unexplained.length} deleted path(s) that no `
    + "non-merge commit on the branch ever touched, which can only be an artefact of how a merge conflict "
    + "was resolved:");
  for (const p of unexplained) console.error(`  ${p}`);
  printRemedy(merge);
  process.exit(EXIT.REFUSE);
}

function printRemedy(merge: string) {
  console.error("Content reverts without a matching deletion are out of scope for this check -- see the "
    + "script's own header.");
  console.error("#2356: NOTHING REVERTS THIS MERGE -- the org fixes forward. This refusal wakes a fixer through "
    + "the gate's `trunk-red` cause. Read the paths above against what this merge actually resolved. If the "
    + "deletion was accidental (the #232 shape), restore them in a NEW pull request "
    + `(\`git checkout ${merge}^1 -- <path>\` for each) and say so on the merged one. If it was `
    + "deliberate, no action is needed here.");
}

/**
 * Paths any NON-MERGE commit unique to the branch (reachable from `p2`, not from `p1`) actually touched. Merge commits are left out on purpose: a sync merge proves nothing about intent, and counting it would let the incident explain itself.
 * @param p1 the merge's first parent
 * @param p2 the merge's second parent, the branch
 * @param options the deleted paths to look up, and the git runner
 * @param options.paths the deleted paths to look up
 * @param options.git_ runs a git command and returns its output, `git` by default
 */
export function branchTouchedPaths(p1: string, p2: string, options: { paths: string[]; git_?: typeof git; }) {
  const { paths, git_ = git } = options;
  const touched = new Set<string>();
  for (const path of paths) {
    const log = git_(["log", "--no-merges", "--oneline", `${p1}..${p2}`, "--", path]);
    if (log.length > 0) touched.add(path);
  }
  return touched;
}

function git(commandArguments: string[]) {
  return execFileSync("git", commandArguments, { encoding: "utf8", env: sandboxGitEnvironment() }).trim();
}

/**
 * Deleted paths: present in `p1`, absent from `merge` -- the D lines of `git diff --name-status p1 merge`. Only deletions are read, so a file reverted in content without disappearing is out of scope.
 * @param p1 the merge's first parent
 * @param merge the merge commit under test
 * @param git_ runs a git command and returns its output, `git` by default
 */
export function deletedPaths(p1: string, merge: string, git_ = git) {
  return git_(["diff", "--name-status", p1, merge]).split("\n").filter(Boolean)
    .filter((line) => line.startsWith("D\t"))
    .map((line) => line.slice(2));
}

/**
 * The merge's parents, or null when `sha` is not a two-parent merge commit (an ordinary, non-merge push
 * to main -- nothing to check; this guard is about CONFLICT RESOLUTION, which only a merge can have).
 * @param sha the commit to check
 * @param git_ runs a git command and returns its output, `git` by default
 */
export function mergeParents(sha: string, git_ = git): MergeParents | null {
  const parents = git_(["log", "-1", "--format=%P", sha]).split(/\s+/).filter(Boolean);
  if (parents.length !== 2) return null;
  return { p1: parents[0], p2: parents[1] };
}

/**
 * PURE. Which deleted paths are unexplained by the branch's own non-merge commits. A re-merge of the two parents, or GitHub's own files list, shows the same missing file, because the branch's internal syncs can drop a file many merges deep, so only the branch's real commits can explain a deletion.
 * @param given the deleted paths and the paths the branch touched
 * @param given.deletedPaths the paths the merge deleted
 * @param given.branchTouchedPaths the deleted paths a non-merge commit on the branch touched
 */
export function unexplainedDeletions({ deletedPaths, branchTouchedPaths }: DeletionEvidence): string[] {
  return deletedPaths.filter((p) => !branchTouchedPaths.has(p));
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) main();
