/**
 * What origin holds, read from this checkout's git: a path or a symbol on main, the other remote branches and which of them carry a symbol.
 */

import { execFileSync } from "node:child_process";

import { sandboxGitEnvironment } from "../lib/git-environment.ts";
import type { ExecFailure, GitDependencies, GitRunner } from "../row-reachability.types.ts";

export const git: GitRunner = (arguments_) => execFileSync("git", arguments_,
  { encoding: "utf8", env: sandboxGitEnvironment(), stdio: ["ignore", "pipe", "pipe"] });

/** The refs this process has already proved readable, so the proof is paid once. */
const provedRefs = new Set<string>();

/**
 * Exported so a test can drive the failure: onMain is the production caller and holds the call site, while this holds the function.
 *
 * @param dependencies the git runner, injected by a test
 * @param dependencies.run the git runner a test injects, which throws to drive the failure
 */
export function proveOriginMainReadable(dependencies?: GitDependencies): void {
  assertOriginMainReadable(dependencies);
}

/**
 * Throws so main()'s CANNOT_ASK path reports it, rather than every path reading as absent. The memo is only for the real git: an injected runner must neither read nor fill it, or the first real call would prove the ref for every later injected one, and a test of this could not fail.
 *
 * @param dependencies the git runner, injected by a test; without it the real git runs
 * @param dependencies.run the git runner a test injects
 */
function assertOriginMainReadable({ run }: GitDependencies = {}) {
  if (run) { run(["rev-parse", "--verify", "--quiet", "origin/main^{commit}"]); return; }
  if (provedRefs.has("origin/main")) return;
  git(["rev-parse", "--verify", "--quiet", "origin/main^{commit}"]);
  provedRefs.add("origin/main");
}

/**
 * Whether path exists on origin/main. cat-file returns 128 for both a missing path and a missing revision, so the revision is proved readable first, and only then does a failure mean the path is absent. Without that, a checkout whose origin/main is missing reports every declared path as absent, which reads as "none of this row's Region has landed".
 *
 * @param path the repository path to look for
 * @param dependencies the git runner, injected by a test
 * @param dependencies.run the git runner, injected by a test
 */
export function onMain(path: string, dependencies?: GitDependencies): boolean {
  assertOriginMainReadable(dependencies);
  return isBlobOnMain(path, dependencies);
}

function isBlobOnMain(path: string, dependencies?: GitDependencies): boolean {
  try {
    (dependencies?.run ?? git)(["cat-file", "-e", `origin/main:${path}`]);
    return true;
  } catch {
    return false;
  }
}

/**
 * Which refs carry this symbol ANYWHERE in their tree — never bounded to the row's Region paths (#719).
 *
 * The old check asked `refsCarrying(path, symbol, refs)` for each of the Region's own files: a branch
 * "carried" a symbol only because it touched a Region file whose TEXT happened to contain the string,
 * which is a red herring the row's own issue names outright — nothing about that branch is where the
 * symbol lives, and a worker sent to "take the row with its branch" would take the wrong one. Searching
 * the ref's whole tree is the same fix as `symbolOnMain`, aimed at "wait for it" instead of "is it here".
 *
 * An exit of 1 is git grep's own no match; any other failure is rethrown, because a ref this checkout cannot read is not a ref that lacks the symbol. An empty ref list never enters the loop, and unsearchedPopulationNote reports that case.
 *
 * @param symbol the string
 * @param refs the list of string
 * @param [dependencies] (#1566) as `symbolOnMain`.
 * @param dependencies.run the function
 */
export function refsCarryingSymbol(symbol: string, refs: string[], { run = git }: GitDependencies = {}) {
  const carrying: string[] = [];
  for (const ref of refs) {
    try {
      run(["grep", "-q", "-F", "-e", symbol, ref]);
      carrying.push(ref);
    } catch (error) {
      rethrowIfUnreadable(error);
    }
  }
  return carrying;
}

function rethrowIfUnreadable(error: unknown): void {
  if ((error as ExecFailure).status !== 1) throw error;
}

/**
 * IS THIS SYMBOL ON `main`, ANYWHERE — never bounded to the row's own Region (#719).
 *
 * The row's named files are the right scope for the REGION question and the wrong one for this: #687's
 * body named five files, `regionPathsFromBody` recovered three (a bare filename after a full path and a
 * glob both dropped a real symbol's home), and `environmentKey` lived in one of the two it missed. It had
 * been on `main` the whole time; searching only the Region's own files reported it absent. `git grep`
 * across the whole tree at `origin/main` is the actual question — "has this landed" — asked of the place
 * it would have landed, not of the row's own guess at where to look.
 *
 * `-F` for a literal substring (matching the old `mainText.includes(name)`, never a regex); `-e` so a
 * symbol cannot be misread as an option. Exit 1 is git grep's own "no match", a real no; anything else
 * (128 for an unreadable revision, say) is a genuine failure and must reach `main()`'s CANNOT_ASK path
 * rather than being read as "not on main".
 * @param name the string
 * @param [dependencies] (#1566) the same git runner `subjectAndRegionFacts` injects,
 *   so the subject half can be driven over a synthetic repository instead of this checkout's `origin/main`.
 * @param dependencies.run the function
 */
export function symbolOnMain(name: string, { run = git }: GitDependencies = {}) {
  try {
    run(["grep", "-q", "-F", "-e", name, "origin/main"]);
    return true;
  } catch (error) {
    if ((error as ExecFailure).status === 1) return false;
    throw error;
  }
}

/**
 * Every remote branch except `main` — the population an unmerged claim is measured against.
 *
 * #772: IT IS PURELY LOCAL. `for-each-ref refs/remotes/origin` reads what this checkout has fetched, not
 * what the remote holds, so a checkout with no remote branches returns ZERO and every "is this symbol
 * carried elsewhere" loop below never runs. The answer is then an empty `carriers` list for every symbol
 * and a STARTABLE verdict — **from an empty population, not from a search.** "Zero unmerged refs" and "no
 * ref carries this" are different facts, and the caller reports the count so they cannot be read as one.
 */
export function unmergedRefs() {
  return git(["for-each-ref", "--format=%(refname:short)", "refs/remotes/origin"]).split("\n")
    .map((r) => r.trim()).filter((r) => r && r !== "origin/main" && !r.startsWith("origin/HEAD"));
}
