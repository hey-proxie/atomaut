import type { ProgramRunner } from "../index.types.ts";

/** The `codex` seam: runs the `codex` CLI with its arguments and an optional timeout, and returns its output. */
export type CodexCaller = (commandArguments: string[], timeout?: number) => string;

/** The arguments of one `codex` run: the candidate program, its arguments, the timeout, and the runner. */
export type CodexOnceOptions = { candidate: string; args: string[]; timeout?: number; runProgram: ProgramRunner; };
