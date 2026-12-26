/** What became of one file that was started: it did something, it did nothing and exited 0, or it could not be loaded, with what it wrote. */
export type StartOutcome = { file: string; outcome: "started" | "did nothing" | `not loaded: ${string}` };

/** The programs one test file starts: those outside `src/commands/`, the commands that handle a piece of work, and the other commands. */
export type ProgramGroup = "started by path" | "work" | "host and reports";

/** How a started program ended: its exit code, null when it was stopped because it took too long, and all it wrote. */
export type ProgramEnd = { status: number | null; said: string };
