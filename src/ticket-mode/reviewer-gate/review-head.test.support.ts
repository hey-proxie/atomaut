// @ts-check
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { sandboxGitEnv } from "../../lib/git-env.ts";
import { tmpDir } from "../../lib/tmp-fixture.ts";

/** The pull request's branch in the remote. */
export const BRANCH = "feat/review-me";

/** Runs `git` with `args` in `cwd` with none of this process's `GIT_*` variables, and answers what it printed, trimmed. */
export const gitIn = (cwd: string, ...args: string[]): string => execFileSync("git", ["-C", cwd, "-c", "user.email=t@example.com", "-c", "user.name=t", ...args], { env: sandboxGitEnv(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

/**
 * A bare remote holding `main` and {@link BRANCH} and no pull reference, and a `clone` of it made when the branch was at `earlier`. The branch is at `head` since, so the clone does not hold that commit. `push` adds a commit to the branch.
 */
export function remoteWithoutPullRef() {
  const dir = tmpDir("review-head-");
  const [remote, author, clone] = ["remote.git", "author", "clone"].map((name) => join(dir, name));
  const earlier = seedRemote({ dir, remote, author });
  gitIn(dir, "clone", "--quiet", remote, clone);
  const push = (file: string): string => pushed(author, file, BRANCH);
  return { dir, remote, clone, earlier, head: push("two"), push };
}

/** Makes the bare `remote` and the `author` clone of it under `dir`, with `main` and {@link BRANCH} pushed, and answers the branch's commit. */
function seedRemote({ dir, remote, author }: Readonly<{ dir: string; remote: string; author: string }>): string {
  gitIn(dir, "init", "--quiet", "--bare", "--initial-branch=main", remote);
  gitIn(dir, "clone", "--quiet", remote, author);
  gitIn(author, "checkout", "--quiet", "-b", "main");
  pushed(author, "base", "main");
  gitIn(author, "checkout", "--quiet", "-b", BRANCH);
  return pushed(author, "one", BRANCH);
}

/** Commits `file` in `repo`, pushes `branch` and answers the commit. */
function pushed(repo: string, file: string, branch: string): string {
  writeFileSync(join(repo, file), file);
  gitIn(repo, "add", file);
  gitIn(repo, "commit", "--quiet", "-m", file);
  gitIn(repo, "push", "--quiet", "origin", branch);
  return gitIn(repo, "rev-parse", "HEAD");
}
