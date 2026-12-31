/** The command's exit codes, and the one way a run that could not ask ends. */
import { CommandStopError } from "../../lib/processes/command-end.ts";

export const EXIT = { OK: 0, STILL_LOW: 1, CANNOT_ASK: 2 };

export function cannotAsk(message: string): never {
  throw new CommandStopError(`CANNOT ASK: ${message}`, EXIT.CANNOT_ASK);
}
