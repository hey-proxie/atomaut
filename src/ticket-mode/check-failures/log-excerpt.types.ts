import type { LeakPattern } from "../pane-screen/pane-redact.types.ts";

/** How long an excerpt may be, in characters, and the leak patterns hidden beside the token shapes. */
export type ExcerptLimits = Readonly<{ chars: number; patterns: readonly LeakPattern[] }>;

/** A failing test and the lines of its error. */
export type Failure = Readonly<{ name: string; message: readonly string[] }>;

/** Whether a line of a log is not in the excerpt yet. */
export type LineCheck = (line: string) => boolean;
