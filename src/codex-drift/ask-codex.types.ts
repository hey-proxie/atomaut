import type { ProgramReader } from "../agents/codex-drift.types.ts";

/** What one candidate program's read gave: its text or its failure, or that the program is not there. */
export type AskOnceAnswer = { text: string } | { failure: string } | { absent: true };

/** The options of one read: the candidate program, its arguments, and the program reader. */
export type AskOnceOptions = { candidate: string; args: string[]; run: ProgramReader };
