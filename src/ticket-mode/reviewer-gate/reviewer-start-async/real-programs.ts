// @ts-check
/** The real programs the async forms run: git, pnpm and the verdict door, each with the environment the synchronous one gives it. */

import { programFailure } from "../../../agents/herdr-agents.ts";
import { sandboxGitEnvironment } from "../../../lib/git-environment.ts";
import { pnpmCliInvocation } from "../../../lib/npm-cli-executable.ts";
import type { ExecOptions } from "../../../plugins/manifest/dependencies.types.ts";
import { realExecAsync } from "../../../plugins/real-seams.ts";
import type { TreeInstallAsync } from "../review-install.types.ts";
import type { GitAsync } from "../reviewer-start-async.types.ts";
import { GIT_TIMEOUT_MS, TREE_INSTALL_TIMEOUT_MS } from "../reviewer-start-steps.ts";
import type { VerdictDoorRun } from "./real-programs.types.ts";

/**
 * The environment options that give a program exactly `environment` and nothing of this process's: what a synchronous spawn given an `env` does, which `realExecAsync` (it lays `env` over this process's) does not.
 * @param environment the only variables the program is given
 */
export const exactly = (environment: Record<string, string>): Pick<ExecOptions, "env" | "withoutEnv"> => ({ env: environment, withoutEnv: Object.keys(process.env).filter((name) => !Object.hasOwn(environment, name)) });

/**
 * The one real `git` of the async forms: 30 s, with every `GIT_*` variable of this process taken off (what `sandboxGitEnvironment` does), as the synchronous `defaultGit` runs it.
 *
 * @param command the program to run, `git`
 * @param arguments_ the arguments of the git call
 * @param options the timeout and folder of the call, when given
 */
export const defaultGitAsync: GitAsync = (command, arguments_, options) => runProgram(command, arguments_, { timeoutMs: options?.timeout ?? GIT_TIMEOUT_MS,
  withoutEnv: withoutGitEnvironment(),
  ...(options?.cwd !== undefined && { cwd: options.cwd }) });

/** The variables of this process that `sandboxGitEnvironment` removes (every `GIT_*`), as the names `realExecAsync` takes off a program's environment. */
function withoutGitEnvironment(): string[] {
  const scrubbed = sandboxGitEnvironment();
  return Object.keys(process.env).filter((name) => !Object.hasOwn(scrubbed, name));
}

/**
 * Runs `file` and resolves its stdout, or rejects with {@link programFailure}'s error: the async form of a synchronous file exec.
 * Async, so a program does not hold the board's loop while it runs.
 *
 * @param file the program to run
 * @param arguments_ its arguments
 * @param options how it runs: its timeout, folder and environment
 */
async function runProgram(file: string, arguments_: string[], options: ExecOptions): Promise<string> {
  const answer = await realExecAsync(file, arguments_, options);
  if (answer.status === 0) return answer.stdout;
  throw programFailure(file, arguments_, answer);
}

/**
 * The one real install: `pnpm` in `cwd`, bounded as the synchronous one is.
 *
 * @param call the folder to install in and the pnpm arguments
 * @param call.cwd the folder pnpm runs in
 * @param call.args the pnpm arguments
 */
export const defaultInstallAsync: TreeInstallAsync = async ({ cwd, args }) => {
  const pnpm = pnpmCliInvocation(args);
  await runProgram(pnpm.command, pnpm.args, { cwd, timeoutMs: TREE_INSTALL_TIMEOUT_MS });
};

/** The verdict door run through `realExecAsync`: the door is a script executed directly, with a PATH and a HOME and nothing else of this process's environment. It rejects with `status` and `stderr` on the error, as `runDoor` throws.
 *
 * @param file the verdict door's script, run directly
 * @param arguments_ its arguments
 * @param environment the variables the door is given, on top of PATH and HOME
 */
export const runDoorAsync: VerdictDoorRun = async (file, arguments_, environment) => {
  await runProgram(file, arguments_, exactly({ PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", ...environment }));
};
