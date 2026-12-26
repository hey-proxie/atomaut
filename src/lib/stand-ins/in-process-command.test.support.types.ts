/** What the command showed: its exit code, and what it wrote to each stream. */
export type Ran = { status: number; stdout: string; stderr: string };

/** What a run wrote to each stream, in the order it was written. */
export type Said = { stdout: string[]; stderr: string[] };

/** Variables to set for a run, where `undefined` unsets one. */
export type Environment = Readonly<Record<string, string | undefined>>;

/** A command's entry, run in this process; a number it returns is its exit code. */
export type CommandRun = () => unknown;

/** A program's entry, handed the words after the program's name. */
export type ProgramRun = (commandArguments: string[]) => unknown;

/** Starts a program's entry with its argument list in place, and resolves when it ends. */
export type ProgramStart = () => Promise<unknown>;

/** Runs a command's entry as node would run a program, printing a crash it does not catch. */
export type CrashingRun = () => Promise<void>;

/** Puts back what a setup changed. */
export type Undo = () => void;
