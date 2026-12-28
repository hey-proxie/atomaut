/**
 * library: `git` for a test that builds a repository of its own -- a commit needs no identity from the machine, and neither its signing, its hooks nor git's own upkeep run.
 * A commit starts `git maintenance` in the background, whose lock file comes and goes in `.git/objects`: a test that copies the repository meanwhile fails with ENOENT.
 */
import { execFileSync } from "node:child_process";

import { sandboxGitEnvironment } from "../git-environment.ts";

const OWN_SETTINGS = ["user.name=fixture", "user.email=fixture@example.invalid", "commit.gpgsign=false", "core.hooksPath=/dev/null", "maintenance.auto=false", "gc.auto=0"];

/** Run `git` with `commandArguments` in `cwd`, and return what it printed. */
export function fixtureGit(cwd: string, ...commandArguments: string[]): string {
  return execFileSync("git", [...OWN_SETTINGS.flatMap((setting) => ["-c", setting]), ...commandArguments], { cwd, env: sandboxGitEnvironment(), encoding: "utf8", stdio: "pipe" });
}
