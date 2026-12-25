/** A command that writes to stdout and answers its exit code. */
export type StdoutRun = () => Promise<number>;

/** The exit code of a command and the lines it wrote to stdout. */
export type StdoutCapture = { code: number; written: string[] };

/** A command that writes to console.error and settles without an answer. */
export type ErrorRun = () => Promise<void>;

/** Puts back what a capture replaced. */
export type RestoreCapture = () => void;
