import type { Refusal } from "../close-rows-for-merged-pr/settle-closed-status.types.ts";
import type { BuildRow, VerifyEffects } from "../close-rows-for-merged-pr/verify-row.types.ts";
import type { LeftoverRow } from "../index.types.ts";
import type { PlannedPr } from "./closing-plan.types.ts";
import type { ClosingRead } from "./closing-read.types.ts";
import type { SettleRow, StripClaimLabels } from "./strip-and-settle.types.ts";

/** Where a refused verify row is said: the rows that failed, the Status refusals, the rows left alone, and the closed builds whose verify row was not filed. */
export type SweepOutcome = { failed: number[]; unsettled: Refusal[]; skipped: number[]; lost?: number[]; };

/** What the sweep's exit is decided on: the rows that failed, the Status refusals, and the closed builds whose verify row was not filed. */
export type SweepExitInput = { failed: number[]; unsettled: Refusal[]; lost?: number[]; };

/** The exit code the sweep takes, and the lines it prints before it. */
export type SweepExitReport = { code: number; lines: string[]; };

/** The effects `closeOnePr` can be given in place of the live ones. */
export type CloseOnePrDependencies = { strip?: StripClaimLabels; settle?: SettleRow; verify?: VerifyEffects; };

/** The arguments `closeReadPr` takes: the PR, its repository, its read closing references, and the effects. */
export type CloseReadArguments = { number: number; repo: string; read: ClosingRead; strip: StripClaimLabels; settle: SettleRow; verify?: VerifyEffects; };

/** The arguments `closeRowsOfPr` takes: the PR, its repository and merge, its plan, the effects, and the refusals so far. */
export type CloseRowsArguments = { number: number; repo: string; sha: string; planned: PlannedPr; strip: StripClaimLabels; settle: SettleRow; unsettled: Refusal[]; };

/** The arguments `closeSweptRow` takes: the PR, its repository, the row, the merge commit, and the leftover row. */
export type CloseSweptRowInput = { number: number; repo: string; rowNumber: number; sha: string; leftover: LeftoverRow | undefined; };

/** The facts `closedRowComment` words the comment on a closed row from. */
export type ClosedRowCommentInput = { number: number; sha: string; rowNumber: number; leftover: LeftoverRow | undefined; };

/** The facts and effects the verify rows of the closed builds are filed with. */
export type VerifyRowsOfPrOptions = { pr: string; mergedAt: string | null; builds: Map<number, BuildRow | null>; effects: VerifyEffects; leftover?: LeftoverRow; };

/** A row the fake code host holds in a sweep test: its number, its state, its title and its body. */
export type WorldRow = { number: number; state: "OPEN" | "CLOSED"; title: string; body: string; };

/** The fields a sweep test sets on one world row, its number always among them. */
export type WorldRowOverride = Partial<WorldRow> & { number: number; };

/** The run a captured log is passed to: it receives the lines printed so far and returns its result. */
export type LogRun<T> = (said: string[]) => T;
