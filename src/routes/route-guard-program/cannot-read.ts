/** The command's exit codes, and the one way a run that could not read ends. */
import { CommandStopError } from "../../lib/processes/command-end.ts";

export const EXIT = { OK: 0, NOT_SENT: 1, CANNOT: 2 };

export function cannot(message: string): never {
  throw new CommandStopError(`CANNOT READ: ${message}`, EXIT.CANNOT);
}
