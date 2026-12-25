/**
 * The types of the `worker:state` command: the exit it may give, the rows it resolves, and the outcomes of the declarations it makes.
 */
import type { Declaration, Gh, RowComment } from "./index.types.ts";

/** An exit: the command stops with this code and writes nothing more. */
export type ExitCode = { exit: number; };

/** A `done` declaration's row, resolved, with the Done-when items it is read against. */
export type ResolvedDoneDeclaration = { declaration: Declaration; items: string[]; };

/** A `done` declaration's resolution, as a reading: the resolved declaration, or an exit. */
export type ResolvedDoneReading = { resolved: ResolvedDoneDeclaration } | ExitCode;

/** The arguments of closing a row on a reading: the declaration, its resolved reading, the repository and the code host's runner. */
export type CloseReadingArguments = { declaration: Declaration; resolved: ResolvedDoneDeclaration; repository: string; gh: Gh; };

/** A `blocked` declaration's row, resolved, with the comments it carries. */
export type ResolvedBlockedRow = { declaration: Declaration; comments: RowComment[]; };

/** A `blocked` declaration's row, resolved, with the answer label's prefix. */
export type ResolvedBlock = { resolved: ResolvedBlockedRow; answerPrefix: string; };

/** The outcome of a `blocked` declaration: its exit, or the lines it printed and the declaration as it is written. */
export type BlockedDeclarationOutcome = ExitCode | { lines: string[]; written: Declaration; };

/** The arguments of labelling a `blocked` reading: the declaration, the reading it resolved to, and the code host's runner. */
export type LabelBlockedArguments = { declaration: Declaration; blocked: ResolvedBlock; gh: Gh; };
