/** How a command ends: it answers its exit code, or stops with a reason, and only its entry file ends the process. */
import type { CommandEntry } from "./command-end.types.ts";

/** Why a command cannot go on, as its user reads it, and the code it ends with. */
export class CommandStopError extends Error {
  override name = "CommandStopError";
  readonly exitCode: number;

  constructor(message: string, exitCode: number, options?: ErrorOptions) {
    super(message, options);
    this.exitCode = exitCode;
  }
}

/**
 * Runs a command and answers the code it ends with: the number `command` answers, else `process.exitCode`, else 0. A {@link CommandStopError} is printed to stderr and its code answered; any other error is thrown on.
 * @param command the command's entry function
 */
export async function exitCodeOf(command: CommandEntry): Promise<number> {
  try {
    const answered = await command();
    return typeof answered === "number" ? answered : Number(process.exitCode ?? 0);
  } catch (error) {
    if (error instanceof CommandStopError) return sayStop(error);
    throw error;
  }
}

function sayStop(stop: CommandStopError): number {
  process.stderr.write(`${stop.message}\n`);
  return stop.exitCode;
}
