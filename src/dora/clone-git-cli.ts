/**
 * The one file of the DORA reading that runs git: every question `CloneGit` asks of a clone, under the repository's read limits (`runGit`).
 */
import { isShaped } from "../trace/shaped.ts";
import type { CloneGit } from "./clone-git.types.ts";
import { runGit } from "./read-budget.ts";
import type { Thrown } from "./read-budget.types.ts";

const TAG_REF_PREFIX = "refs/tags/";

/**
 * The real clone at `path`.
 * @param path the clone's path
 */
export function cloneGitCli(path: string): CloneGit {
  return {
    holds: (commit) => isGitExitZero(path, ["rev-parse", "--verify", "--quiet", `${commit}^{commit}`]),
    isAncestor: (older, newer) => isGitExitZero(path, ["merge-base", "--is-ancestor", older, newer]),
    commitsBetween: (base, head) => lines(runGit(path, ["rev-list", "--reverse", "--topo-order", `${base}..${head}`])),
    parentsOf: (commit) => runGit(path, ["rev-list", "--parents", "-n", "1", commit]).trim().split(" ").slice(1),
    tagCommits: () => tagCommits(path),
    fetchTags: () => void runGit(path, ["fetch", "--quiet", "--tags", "origin"]),
  };
}

/** @param text @returns {string[]} the lines that say something */
const lines = (text: string): string[] => text.split("\n").filter((line) => line !== "");

/**
 * Every tag the clone holds and the commit it names, from ONE `for-each-ref`: `%(*objectname)` is the commit an annotated tag points at, empty for a lightweight one, whose `%(objectname)` is it.
 * @param path the clone's path
 */
function tagCommits(path: string): Map<string, string> {
  return new Map(lines(runGit(path, ["for-each-ref", "--format=%(refname) %(*objectname) %(objectname)", "refs/tags"])).map(tagOfLine));
}

/** @param line one `for-each-ref` line @returns {[string, string]} the tag and its commit */
function tagOfLine(line: string): [string, string] {
  const [name, peeled, object] = line.split(" ", 3);
  return [name.slice(TAG_REF_PREFIX.length), peeled === "" ? object : peeled];
}

/**
 * @param clone the clone to run git in
 * @param arguments_ the git arguments
 * @returns whether `git -C clone <arguments_>` exits 0; exit 1 is the answer "no", any other failure throws
 */
function isGitExitZero(clone: string, arguments_: string[]): boolean {
  try {
    runGit(clone, arguments_);
    return true;
  } catch (error) {
    if (isShaped<Thrown>(error) && error.status === 1) return false;
    throw error;
  }
}
