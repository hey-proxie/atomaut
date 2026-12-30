/** The command's exit codes, and the one way a run that could not ask ends. */

export const EXIT = { OK: 0, STILL_LOW: 1, CANNOT_ASK: 2 };

export function cannotAsk(message: string): never {
  process.stderr.write(`CANNOT ASK: ${message}\n`);
  process.exit(EXIT.CANNOT_ASK);
}
