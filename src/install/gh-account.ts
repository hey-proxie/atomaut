import type { Account, CallFailure, Program, ProgramRunner, ThrowingRunner } from "./gh-account.types.ts";

/**
 * A runner that acts as `account`, from a runner that throws on a failure (`defaultGh`). The directory is set on this process's environment for the one call, and put back after it: the
 * call is synchronous, so nothing else runs in between. A failure is its status and its error output, and never a throw.
 * @param run the runner the calls go through, which throws on a failure
 * @param account the account the calls act as, set by its config directory
 */
export function asAccount(run: ThrowingRunner, account: Account): ProgramRunner {
  return (commandArguments) => {
    const saved = process.env.GH_CONFIG_DIR;
    if (account.GH_CONFIG_DIR !== undefined) process.env.GH_CONFIG_DIR = account.GH_CONFIG_DIR;
    return answerThenRestore(run, commandArguments, saved);
  };
}

function answerThenRestore(run: ThrowingRunner, commandArguments: string[], saved: string | undefined): Program {
  try {
    return { status: 0, stdout: run(commandArguments), stderr: "" };
  } catch (error) {
    const failure = error as CallFailure;
    return { status: failure.status ?? null, stdout: "", stderr: String(failure.stderr || failure.message || "") };
  } finally {
    if (saved === undefined) delete process.env.GH_CONFIG_DIR;
    else process.env.GH_CONFIG_DIR = saved;
  }
}
