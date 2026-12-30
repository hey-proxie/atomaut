/** The `codex` seam: which of the places the CLI is installed in is run. */
import { join } from "node:path";

import type { ProgramRunner } from "../index.types.ts";
import type { CodexCaller, CodexOnceOptions } from "./codex-caller.types.ts";

/**
 * The `codex` seam for `home`: the CLI on PATH, or the one the standalone installer leaves in `~/.local/bin`.
 * @param home the home directory to look in
 * @param runProgram runs a program with its arguments and returns its output
 */
export function codexCaller(home: string, runProgram: ProgramRunner): CodexCaller {
  return (commandArguments: string[], timeout?: number) => {
    for (const candidate of ["codex", join(home, ".local", "bin", "codex")]) {
      const out = runCodexOnce({ candidate, args: commandArguments, timeout, runProgram });
      if (out !== null) return out;
    }
    throw new Error("no `codex` on PATH or in ~/.local/bin");
  };
}

function runCodexOnce({ candidate, args, timeout, runProgram }: CodexOnceOptions): string | null {
  try {
    return runProgram(candidate, args, timeout);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return null;
  }
}
