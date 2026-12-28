/**
 * The real git the pool tests run in their own repositories: the one synchronous spawn these tests make, kept in a module the lint rule reads as a test file.
 */
import { execFileSync } from "node:child_process";

import { sandboxGitEnvironment } from "../../../lib/git-environment.ts";

/**
 * Real git with every `GIT_*` scrubbed, for the pool's own reads of a clone's remote in these tests.
 * @param cwd the folder git runs in
 * @param arguments_ the git arguments
 */
export const gitIn = (cwd: string, arguments_: string[]) => execFileSync("git", arguments_, { cwd, env: sandboxGitEnvironment(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
