// @ts-check
import { spawnSync } from "node:child_process";
import { sandboxGitEnv as sandboxGitEnvironment } from "../../lib/git-env.ts";
import type { Ancestry, CopyGit } from "./index.types.ts";
import type { GitResult } from "./tool-copy-git.types.ts";

const GIT_TIMEOUT_MS = 10_000;
export const SHORT_SHA = 7;

/** `git` run in `cwd` with `arguments_`, under a timeout and a scrubbed environment. */
function git(cwd: string, arguments_: readonly string[]): GitResult {
  const result = spawnSync("git", ["-C", cwd, ...arguments_], { encoding: "utf8", timeout: GIT_TIMEOUT_MS, env: sandboxGitEnvironment(), stdio: ["ignore", "pipe", "ignore"] });
  return { status: result.status, stdout: result.stdout ?? "" };
}

const firstLine = (result: GitResult): string | null => (result.status === 0 ? result.stdout.trim().split("\n", 1)[0] || null : null);

/** What the exit `status` of `merge-base --is-ancestor` says: 1 means not an ancestor; any other status but 0 means git lacks the commit or could not run. */
function ancestryOf(status: number | null): Ancestry {
  if (status === 0) return "ancestor";
  return status === 1 ? "not-ancestor" : "unknown";
}

export const copyGitCli: CopyGit = {
  exactTag: (root) => firstLine(git(root, ["describe", "--tags", "--exact-match"])),
  shortHead: (root) => firstLine(git(root, ["rev-parse", `--short=${SHORT_SHA}`, "HEAD"])),
  commitOf: (repository, revision) => firstLine(git(repository, ["rev-parse", "--verify", "--quiet", revision])),
  ancestry: (repository, { ancestor, commit }) => ancestryOf(git(repository, ["merge-base", "--is-ancestor", ancestor, commit]).status),
};
