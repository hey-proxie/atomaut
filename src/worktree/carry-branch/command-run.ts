/** The runner the carry's git commands go through. Relative imports only, as `../carry-branch.ts` says. */
import { execFileSync } from "node:child_process";

import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { assertNoLeakInArgv } from "../../lib/leak-patterns.ts";
import type { CommandRun } from "../carry-branch.types.ts";

/**
 * Runs a program behind the leak guard. The guard sits in the spawn helper, not at each call site, so no call can skip it.
 * @param command the program to run
 * @param commandArguments its arguments
 * @param options the working directory, when one is given
 */
export const defaultRun: CommandRun = (command, commandArguments, options = {}): string => {
  assertNoLeakInArgv(command, commandArguments);
  return execFileSync(command, commandArguments, { ...options, env: sandboxGitEnvironment(), encoding: "utf8" });
};
