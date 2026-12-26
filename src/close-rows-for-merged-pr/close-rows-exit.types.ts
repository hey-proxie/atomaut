import type { unsettledVerdict } from "../settle-closed-status.ts";
import type { Refusal } from "../settle-closed-status.types.ts";

/** The rows that could not be closed, and the refusals of the Statuses that did not move */
export type CloseRowsOutcome = { failed: number[]; unsettled: Refusal[]; };

/** The exit code of a close-rows run and the lines to print */
export type CloseRowsExit = { code: number; lines: string[]; };

/** The verdict on the refusals of the Statuses that did not move, as `unsettledVerdict` gives it */
export type UnsettledVerdict = ReturnType<typeof unsettledVerdict>;

/** What the unsettled lines are written from: the refusals, their verdict and the log prefix */
export type UnsettledLinesInput = { unsettled: Refusal[]; verdict: UnsettledVerdict; prefix: string; };

/** A row named by its number, as a refusal names it */
export type NamedRow = { row: number; };
