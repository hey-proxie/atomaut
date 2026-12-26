/** The types of unit-facts.ts. */

/** One `ExecStartPre` command of the unit and how long it ran: `wallMs` is `null` when its start or exit time cannot be read, which is not zero. */
export type PrestartStep = { command: string; wallMs: number | null };

/** What systemd says about one run: the prestart time, each prestart command's wall, and the unit's peak memory in kilobytes. */
export type UnitFacts = { prestartMs: number | null; prestartSteps: PrestartStep[] | null; cgroupPeakKb: number | null; };

/** Reads a file's text, by its path. */
export type TextReader = (path: string) => string;

/** Runs a program with its arguments, and gives its output. */
export type CommandRunner = (file: string, commandArguments: string[]) => string;

/** The readers the unit's facts are read through. */
export type UnitReaders = { readText: TextReader; run: CommandRunner; };

/** The environment, the file reader and the command runner the unit's facts are read through, each optional. */
export type UnitFactsOptions = { env?: NodeJS.ProcessEnv; readText?: TextReader; run?: CommandRunner; };
