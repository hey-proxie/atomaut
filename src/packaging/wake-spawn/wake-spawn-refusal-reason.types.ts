/** An error from a command that failed, which carries the command's error output. */
export type CommandFailure = Error & { stderr: string };
