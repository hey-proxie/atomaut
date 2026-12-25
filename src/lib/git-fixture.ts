/**
 * library: `git` for a test that builds a repository of its own -- a commit needs no identity from the machine, and neither its signing nor its hooks run
 */
import { execFileSync } from "node:child_process";
import { sandboxGitEnv as sandboxGitEnvironment } from "./git-env.ts";

const OWN_SETTINGS = ["user.name=fixture", "user.email=fixture@example.invalid", "commit.gpgsign=false", "core.hooksPath=/dev/null"];

/** Run `git` with `commandArguments` in `cwd`, and return what it printed. */
export function fixtureGit(cwd: string, ...commandArguments: string[]): string {
  return execFileSync("git", [...OWN_SETTINGS.flatMap((setting) => ["-c", setting]), ...commandArguments], { cwd, env: sandboxGitEnvironment(), encoding: "utf8", stdio: "pipe" });
}
