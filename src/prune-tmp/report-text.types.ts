import type { Verdict } from "./index.types.ts";
/** The refusal lines printed one by one, and the tally of the refusals past the print limit by reason. */
export type RefusalSplit = { lines: string[]; tally: Map<string, number>; };
/** One refusal and how many refusals of each family have been printed so far. */
export type RefusalPrint = { entry: Verdict; printed: Map<string, number>; };

/** Whether a refusal is counted in the tally, under its key, or printed as one line. */
export type RefusalOutcome = { counted: true; key: string; } | { line: string; };
