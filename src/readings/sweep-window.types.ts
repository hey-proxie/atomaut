import type { recordFailures } from "../failures/failure-ledger.ts";

/** The state of one sweep's window: open, stalled (no pull request opened in time, still frozen), or overrun (its box is spent, released). */
export type SweepWindowState = "open" | "stalled" | "overrun";
/** The times a window is judged by: the claim, the pull request's opening when there is one, and now. */
export type Clock = { claimedAt: number; prOpenedAt: number | null; now: number };
/** One claimed sweep row, as the freeze reads it. */
export type SweepRow = {
  number: number; session: string | null; files: string[]; claimedAt: number; prOpenedAt: number | null;
  /** which reports are already on the row since the claim */
  reported: { stalled: boolean; overrun: boolean };
};
/** The GitHub reader and the repositories the sweep rows are read from, each live when omitted. */
export type SweepReads = { run?: (arguments_: string[]) => string; repo?: string; repos?: readonly { key: string; repo: string }[] };
/** A claimed row as the listing returns it: its number, labels and body. */
export type ListedRow = { number: number; labels?: { name: string }[]; body?: string | null };
/** The seams of the row writes: the comment, the ledger append and where the ledger is. Each defaults to the live one. */
export type ReportIo = {
  comment?: (row: number, body: string) => void; record?: typeof recordFailures; logPath?: () => string; report?: (line: string) => void;
};
/** One write to make, a row comment or a ledger append. */
export type WriteAction = () => void;
/** Where a stderr line of the report goes. */
export type ReportLine = (line: string) => void;
/** The inputs of recording a refused claim after the holder's overrun notice. */
export type RecordOverrunRefusalOptions = { issueNumber: number; reads?: SweepReads; now?: number; io?: ReportIo };
/** The inputs of the claim's half of the freeze: its files, its number, and the reads, clock and seams. */
export type SweepFreezeAtClaimOptions = { myFiles: string[]; issueNumber: number; reads?: SweepReads; now?: number; io?: ReportIo };
/** The inputs of making the row writes a set of sweeps calls for. */
export type ReportSweepWindowsOptions = { now: number; repo?: string; run?: (arguments_: string[]) => string; io?: ReportIo };
/** The inputs of reporting one sweep: the time, the tracker repository and the writes already bound. */
export type ReportOneSweepInput = { now: number; repo: string; writes: Required<ReportIo> };
/** The claim's time and the reports already on its row. */
export type ClaimOf = { claimedAt: number; reported: SweepRow["reported"] };
/** A pull request as the code repositories list it: when it was created and what it says. */
export type PullRequestDate = { created_at?: string; body?: string | null };
/** The inputs of the freeze over sweeps already read: the claim's files and number, the sweeps read, and the clock. */
export type SweepFreezeOfOptions = { myFiles: string[]; issueNumber: number; sweeps: SweepRow[] | null; now?: number };
/** The inputs of the freeze verdict over sweeps already read. */
export type SweepFreezeReasonOptions = { myFiles: string[]; issueNumber: number; sweeps: SweepRow[]; now: number };
/** The inputs of the filing half of the freeze: the session, the row's body, and the reads, clock and seams. */
export type SweepFilingAtFilingOptions = { session: string; body: string; reads?: SweepReads; now?: number; io?: ReportIo };
/** The inputs of the verdict on a filing: the session, the row's body, the sweeps read and the clock. */
export type SweepFilingReasonOptions = { session: string; body: string; sweeps: SweepRow[]; now: number };

/** Where one code repository's pull requests are read from, and the tracker their declared rows are in. */
export type PullOpeningsOf = { codeRepository: string; trackerRepo: string };

/** The inputs of the test that files through the create-issue path: the session, its region and how long its pull request has been open. */
export type FileThroughInput = { session: string; region: string; prMinutesAgo: number };

/** What a call made while its standard error was captured returned, and what it wrote there. */
export type CapturedRun<T> = { result: T; stderr: string };

/** A call that is run once and returns its value. */
export type RunOnce<T> = () => T;
