// @ts-check
import { spawnSync } from "node:child_process";
import { sandboxGitEnv } from "../../lib/git-env.ts";

const GIT_TIMEOUT_MS = 10_000;
export const SHORT_SHA = 7;

/** Whether one commit comes before another. `unknown` is git lacking a commit or not running, which is not the same as `not-ancestor`. */
export type Ancestry = "ancestor" | "not-ancestor" | "unknown";

/**
 * What a comparison of two copies asks git. Null is git not answering with a name: there is none, or it could not be asked.
 * `tool-copy-git-memory.test.support.ts` answers the same from memory, and `tool-copy-git.e2e.test.ts` holds the two to one list of cases.
 */
export type CopyGit = Readonly<{
  /** The tag that names exactly the commit checked out in `root`. */
  exactTag: (root: string) => string | null;
  /** The first {@link SHORT_SHA} digits, or more where git needs them, of the commit checked out in `root`. */
  shortHead: (root: string) => string | null;
  /** The commit `revision` names in the repository at `repo`. */
  commitOf: (repo: string, revision: string) => string | null;
  /** Whether `ancestor` of `pair` comes before its `commit` in the repository at `repo`, or is it. */
  ancestry: (repo: string, pair: Readonly<{ ancestor: string; commit: string }>) => Ancestry;
}>;

type GitResult = Readonly<{ status: number | null; stdout: string }>;

/** `git` run in `cwd` with `args`, under a timeout and a scrubbed environment. */
function git(cwd: string, args: readonly string[]): GitResult {
  const result = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8", timeout: GIT_TIMEOUT_MS, env: sandboxGitEnv(), stdio: ["ignore", "pipe", "ignore"] });
  return { status: result.status, stdout: result.stdout ?? "" };
}

const firstLine = (result: GitResult): string | null => (result.status === 0 ? result.stdout.trim().split("\n")[0] || null : null);

/** What the exit `status` of `merge-base --is-ancestor` says: 1 means not an ancestor; any other status but 0 means git lacks the commit or could not run. */
function ancestryOf(status: number | null): Ancestry {
  if (status === 0) return "ancestor";
  return status === 1 ? "not-ancestor" : "unknown";
}

export const copyGitCli: CopyGit = {
  exactTag: (root) => firstLine(git(root, ["describe", "--tags", "--exact-match"])),
  shortHead: (root) => firstLine(git(root, ["rev-parse", `--short=${SHORT_SHA}`, "HEAD"])),
  commitOf: (repo, revision) => firstLine(git(repo, ["rev-parse", "--verify", "--quiet", revision])),
  ancestry: (repo, { ancestor, commit }) => ancestryOf(git(repo, ["merge-base", "--is-ancestor", ancestor, commit]).status),
};
