/** Test support: the repository of kept records that `wake-entry.test.ts` and its end-to-end file both prune. Each runs `git` through its own stand or the real one. */
import { execFileSync } from "node:child_process";

import { sandboxGitEnvironment } from "../../lib/git-environment.ts";

/** A repository at `directory` on `main` with one commit, and `agent/merged-9` branched from it, so the branch is merged. Returns the git runner for it. */
export function initRepositoryWithMergedBranch(directory: string) {
  const git = (...arguments_: string[]) => execFileSync("git", ["-C", directory, ...arguments_], { env: sandboxGitEnvironment(), encoding: "utf8" });
  git("init", "-q", "-b", "main");
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "base");
  git("branch", "agent/merged-9");
  return git;
}
