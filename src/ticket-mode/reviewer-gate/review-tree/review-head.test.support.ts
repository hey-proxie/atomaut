// @ts-check
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { sandboxGitEnvironment } from "../../../lib/git-environment.ts";
import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import type { RemoteSeed } from "./review-head.types.ts";

/** The pull request's branch in the remote. */
export const BRANCH = "feat/review-me";

/**
 * Runs `git` with `args` in `cwd` with none of this process's `GIT_*` variables, and answers what it printed, trimmed.
 * @param cwd the directory git runs in
 * @param arguments_ the arguments given to git
 */
export const gitIn = (cwd: string, ...arguments_: string[]): string => execFileSync("git", ["-C", cwd, "-c", "user.email=t@example.com", "-c", "user.name=t", ...arguments_], { env: sandboxGitEnvironment(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

/**
 * A bare remote holding `main` and {@link BRANCH} and no pull reference, and a `clone` of it made when the branch was at `earlier`. The branch is at `head` since, so the clone does not hold that commit. `push` adds a commit to the branch.
 */
export function remoteWithoutPullRef() {
  const directory = temporaryDirectory("review-head-");
  const [remote, author, clone] = ["remote.git", "author", "clone"].map((name) => join(directory, name));
  const earlier = seedRemote({ dir: directory, remote, author });
  gitIn(directory, "clone", "--quiet", remote, clone);
  const push = (file: string): string => pushed(author, file, BRANCH);
  return { dir: directory, remote, clone, earlier, head: push("two"), push };
}

/** Makes the bare `remote` and the `author` clone of it under `dir`, with `main` and {@link BRANCH} pushed, and answers the branch's commit. */
function seedRemote({ dir, remote, author }: RemoteSeed): string {
  gitIn(dir, "init", "--quiet", "--bare", "--initial-branch=main", remote);
  gitIn(dir, "clone", "--quiet", remote, author);
  gitIn(author, "checkout", "--quiet", "-b", "main");
  pushed(author, "base", "main");
  gitIn(author, "checkout", "--quiet", "-b", BRANCH);
  return pushed(author, "one", BRANCH);
}

/**
 * Commits `file` in `repo`, pushes `branch` and answers the commit.
 * @param repository the clone
 * @param file the file to commit
 * @param branch the branch to push
 */
function pushed(repository: string, file: string, branch: string): string {
  writeFileSync(join(repository, file), file);
  gitIn(repository, "add", file);
  gitIn(repository, "commit", "--quiet", "-m", file);
  gitIn(repository, "push", "--quiet", "origin", branch);
  return gitIn(repository, "rev-parse", "HEAD");
}
