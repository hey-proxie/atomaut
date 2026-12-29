/**
 * git and the code host's CLI, run in the home checkout with the git variables taken off.
 */

import { execFileSync } from "node:child_process";

import { sandboxGitEnvironment } from "../lib/git-environment.ts";
import { assertNoLeakInArgv } from "../lib/leak-patterns.ts";
import { rows } from "../plugins/rows.ts";
import { HOME_CHECKOUT } from "../project/project-config.ts";

export const ROOT = HOME_CHECKOUT;

/**
 * A leaked GIT_DIR from a hook makes git read another repository, and this report reads only local branches and
 * push state, so it would be confidently wrong. Every spawn therefore scrubs the GIT_* variables.
 *
 * @param arguments_ the git arguments
 */
export function git(arguments_: string[]) {
  return execFileSync("git", arguments_,
    { encoding: "utf8", cwd: ROOT, env: sandboxGitEnvironment(), maxBuffer: 32 * 1024 * 1024 }).trim();
}

/**
 * Runs the code host's CLI in the repository root with the git variables taken off. The leak check sits in the
 * spawn helper, so every consumer of gh is covered. Every call passes --repo, so gh does not resolve from git
 * remotes; the variables are scrubbed anyway, because gh shells git internally and the defence should not depend
 * on knowing which subprocess reads which variable.
 *
 * @param arguments_ the gh arguments
 */
export function gh(arguments_: string[]) {
  return rows().runnerWith({ cwd: ROOT, withoutGitEnv: true, maxBuffer: 32 * 1024 * 1024, guard: (argv) => assertNoLeakInArgv(rows().command, [...argv]) })(arguments_);
}
