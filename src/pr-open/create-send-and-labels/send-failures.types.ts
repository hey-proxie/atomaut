import type { GitFactRead } from "../create-send-and-labels.types.ts";
import type { ErrorLine } from "../index.types.ts";

/** A refused send: its mode, the throw, the tree's reads and the printer. */
export type SendFailureDependencies = { mode: string; error: unknown; fact: GitFactRead; head: () => string; err: ErrorLine };

/** A landed create whose following step failed: the branch, head, the step's arguments, the error's message, and the printer. */
export type LandedFailureInput = { mode: string; branch: string; head: string; step: string[]; message: string; err: ErrorLine };

/** A landed create's failed step, as the line reports it: the mode, branch, head, the step's arguments and the error's message. */
export type LandedThenFailedInput = { mode: string; branch: string; head: string; step: string[]; message: string };

/** The input of the line a refused send is printed with: the mode, the branch, the head and the message. */
export type SendFailureLineInput = { mode: string; branch: string; head: string; message: string };

/** A step that may throw and is run once. */
export type Attempt = () => void;

/** Answers the number a failed attempt exits with, given the error it threw. */
export type OnThrow = (error: unknown) => number;
