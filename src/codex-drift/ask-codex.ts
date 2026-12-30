/** Asking the Codex programs: `codex` on the PATH or in `~/.local/bin`, a program that is not there told apart from a read that failed. */
import { execFileSync } from "node:child_process";
import { join } from "node:path";

import type { Asker, AskerAnswer, CauseFields, ProgramReader } from "../agents/codex-drift.types.ts";
import type { AskOnceAnswer, AskOnceOptions } from "./ask-codex.types.ts";

/** How long one read of `codex` may take: the check runs under the tick, and a wedged daemon must not hold it. */
const CODEX_READ_TIMEOUT_MS = 10_000;

/**
 * What a failed read said: the errno code when there is one, else the message's first line.
 * @param cause the error the failed read threw
 */
export const causeOf = (cause: unknown): string => {
  const { code, message = String(cause), stderr = "" } = cause as CauseFields;
  const said = String(stderr).trim() || String(message).split("\n", 1)[0];
  return typeof code === "string" ? `${code}: ${said}` : said;
};

/**
 * The reader of a program's output for `home`: `codex` is tried on the PATH and then in `<home>/.local/bin`, and a program that is not there is `absent`, not a failure.
 * The tick runs the check under a unit's PATH and a person runs `host:check` under theirs, so both places are tried.
 * @param home the host's home, where `.local/bin` is looked in
 * @param run returns a program's stdout and throws as `execFileSync` does
 */
export function askerFor(home: string, run: ProgramReader): Asker {
  return (program: string, commandArguments: string[]): AskerAnswer => {
    const candidates = program === "codex" ? ["codex", join(home, ".local", "bin", "codex")] : [program];
    for (const candidate of candidates) {
      const asked = askOnce({ candidate, args: commandArguments, run });
      if (!("absent" in asked)) return asked;
    }
    return { absent: true };
  };
}

function askOnce({ candidate, args, run }: AskOnceOptions): AskOnceAnswer {
  try {
    return { text: run(candidate, args) };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { absent: true };
    return { failure: causeOf(error) };
  }
}

/**
 * @param program the program to run
 * @param commandArguments its arguments
 */
export function runProgram(program: string, commandArguments: string[]): string {
  return execFileSync(program, commandArguments, { encoding: "utf8", timeout: CODEX_READ_TIMEOUT_MS, stdio: ["ignore", "pipe", "pipe"] });
}
