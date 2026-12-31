/** A command's entry function: it answers its exit code, or nothing when it sets `process.exitCode` or simply went well. */
export type CommandEntry = () => unknown;
