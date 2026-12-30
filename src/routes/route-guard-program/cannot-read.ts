/** The command's exit codes, and the one way a run that could not read ends. */

export const EXIT = { OK: 0, NOT_SENT: 1, CANNOT: 2 };

export function cannot(message: string): never {
  process.stderr.write(`CANNOT READ: ${message}\n`);
  process.exit(EXIT.CANNOT);
}
