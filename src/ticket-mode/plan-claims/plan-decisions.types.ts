import type { linesOf } from "../decisions/ticket-decisions.ts";

/** The lines of a plan, as the decision blocks are read from them. */
export type Lines = ReturnType<typeof linesOf>;

/** A decision block: its text as the plan words it, and the index of the line it ends before. */
export type DecisionBlock = Readonly<{ text: string; end: number }>;
