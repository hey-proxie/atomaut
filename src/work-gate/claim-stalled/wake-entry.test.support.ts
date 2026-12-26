/** Test support: the repository of kept records that `wake-entry.test.ts` and its end-to-end file both prune. Each runs `git` through its own stand or the real one. */
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { NOW } from "./claim-stalled-fixture.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { StallRecord } from "./wake-entry.test.types.ts";

/** A stored record of a kept claim, for a tree at `worktree` on `branch`. */
export const record = (branch: string, worktree: string): StallRecord => ({ worktree, branch, from: "worker-1", at: NOW, why: "merged", dirty: 0, unpushed: 0 });

/** A scratch `origin`/primary pair: `main` published, plus one local branch that is MERGED into main and one holding a commit nowhere else. */
export function keptScratch() {
  const root = temporaryDirectory("a11y-2864-");
  const git = initRepositoryWithMergedBranch(root);
  git("checkout", "-q", "-b", "agent/unmerged-8");
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "work only here");
  git("checkout", "-q", "main");
  const keptPath = join(root, "kept-claims.json");
  const branches = () => git("branch", "--format=%(refname:short)").split("\n").filter(Boolean);
  return { root, keptPath, git, record, branches };
}

/** A repository at `directory` on `main` with one commit, and `agent/merged-9` branched from it, so the branch is merged. Returns the git runner for it. */
export function initRepositoryWithMergedBranch(directory: string) {
  const git = (...arguments_: string[]) => execFileSync("git", ["-C", directory, ...arguments_], { env: sandboxGitEnvironment(), encoding: "utf8" });
  git("init", "-q", "-b", "main");
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "base");
  git("branch", "agent/merged-9");
  return git;
}
