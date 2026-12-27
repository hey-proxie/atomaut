/** What the board gives `execFile`: the file, its arguments, its options and what hears the answer. */
export type ExecFileArguments = [file: string, commandArguments: unknown, options: unknown, done: (error: unknown, stdout: string, stderr: string) => void];

export type ExecFileCall = (...call: ExecFileArguments) => unknown;

/** The part of `node:child_process` the stand-in replaces. */
export type ReplaceableChildProcess = { execFile: ExecFileCall };
