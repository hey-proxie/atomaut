import type { closurePlan } from "./close-rows-for-merged-pr/closure-plan.ts";
import type { StripClaimLabelsOptions } from "./close-rows-for-merged-pr.types.ts";
import type { DeclaredRow } from "./plugins/contracts/code-host-rows-closing.types.ts";
import type { Refusal, SettleOutcome } from "./settle-closed-status.types.ts";
import type { BuildRow, VerifyEffects } from "./verify-row.types.ts";
import type { LeftoverRow } from "./index.types.ts";

/** A merged pull request the sweep names by its number. */
export type MergedPr = { number: number; };

/** Where a refused verify row is said: the rows that failed, the Status refusals, the rows left alone, and the closed builds whose verify row was not filed. */
export type SweepOutcome = { failed: number[]; unsettled: Refusal[]; skipped: number[]; lost?: number[]; };

/** What the sweep's exit is decided on: the rows that failed, the Status refusals, and the closed builds whose verify row was not filed. */
export type SweepExitInput = { failed: number[]; unsettled: Refusal[]; lost?: number[]; };

/** The exit code the sweep takes, and the lines it prints before it. */
export type SweepExitReport = { code: number; lines: string[]; };

/** The function that strips a row's claim labels. */
export type StripClaimLabels = (rowNumber: number, labels: string[], options: StripClaimLabelsOptions) => void;

/** The function that settles a row's Status and returns the refusal for it, when it did not move. */
export type SettleRow = (rowNumber: number) => SettleOutcome;

/** The effects `closeOnePr` can be given in place of the live ones. */
export type CloseOnePrDependencies = { strip?: StripClaimLabels; settle?: SettleRow; verify?: VerifyEffects; };

/** A merged pull request's closing references, read in one lookup: its rows with their labels, their build rows, and the merge facts. */
export type ClosingRead = { issues: DeclaredRow[]; builds: Map<number, BuildRow | null>; sha: string; prMergedAt: string | null; headRefName: string | null; prBody: string; };

/** One merged pull request's plan: the rows it closes and the rows it could not read, with the leftover a `Closes: none` named. */
export type PlannedPr = { plan: ReturnType<typeof closurePlan>; unreadable: number[]; leftover: LeftoverRow | undefined; };

/** The plan a `Closes: none` naming the PR's own row makes: the plan, its leftover row, and the rows it could not read. */
export type OwnRowPlan = { plan: ReturnType<typeof closurePlan>; leftover: LeftoverRow; unreadable: number[]; };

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

/** The facts `closesNoneOwnRowPlan` reads a `Closes: none` on: the PR, its repository, its merge, its branch and its body. */
export type ClosesNoneSweepFacts = { number: number; repo: string; prMergedAt: string | null; headRefName: string | null; prBody: string; };

/** The effects `settleAlreadyClosed` strips and settles with. */
export type StripAndSettleDependencies = { strip: StripClaimLabels; settle: SettleRow; };

/** One row to strip the claim labels of, and settle: its number, its labels, its repository, and the effects. */
export type StripAndSettleInput = { rowNumber: number; labels: string[]; repo: string; strip: StripClaimLabels; settle: SettleRow; };

/** A closing reference's row with its build row, as the verify row is filed from. */
export type ClosingRowBuild = { number: number; build: BuildRow | null; };

/** One read of the merged pull request, which a retry may run again. */
export type ReadAttempt<T> = () => T;

/** The wait between two attempts of a read, in milliseconds. */
export type Pause = (ms: number) => void;

/** A failed attempt to read a merged pull request: its cause, which attempt it was, and the wait before the next. */
export type FailedAttempt = { cause: unknown; attempt: number; pause: Pause; };

/** A row the fake code host holds in a sweep test: its number, its state, its title and its body. */
export type WorldRow = { number: number; state: "OPEN" | "CLOSED"; title: string; body: string; };

/** The fields a sweep test sets on one world row, its number always among them. */
export type WorldRowOverride = Partial<WorldRow> & { number: number; };

/** The run a captured log is passed to: it receives the lines printed so far and returns its result. */
export type LogRun<T> = (said: string[]) => T;
