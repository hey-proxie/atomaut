/** What a command printed and how it ended: its standard output and error, and its exit status. */
export type CommandRun = { stdout: string; stderr: string; status: number };

/** A home of its own for a command: its path, the spare registry in it, and what closes it. */
export type ClaimHome = { home: string; registry: string; close: () => void };

/** Gives a stream and the exit status back to their owners. */
export type RestoreEnvironment = () => void;

/** What a command has printed so far, and how to give the streams back. */
export type CommandCapture = { said: () => Pick<CommandRun, "stdout" | "stderr">; stop: () => void };

/** One stream's writes, as collected so far, and how to stop collecting them. */
export type StreamCapture = { text: () => string; stop: () => void };
