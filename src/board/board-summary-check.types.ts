import type { GhRun } from "./board-data.types.ts";

/** A verdict of the summary check: its exit code, and the message it prints. */
export type Verdict = { code: number; message: string; };

/** The summary as `origin/main` has it: its text when present, whether `origin/main` could be asked, and what the read said. */
export type RemoteSummary = { text: string | null; asked: boolean; why: string; };

/** The absence of a summary: the edition's day, and whether this is the 07:15 reminder rather than the 07:45 check. */
export type AbsenceNotice = { day: string; reminder: boolean; };

/** The writing time a summary states, and how many minutes it is from the moment compared with. */
export type StatedWritingTime = { stated: string; driftMinutes: number; };

/** What the drift from an instant is measured with: the stated time, the day and month it names, and the instant it is compared with. */
export type InstantDriftInput = {
  stated: string; statedOfDay: number; day: string; monthName: string; now: Date;
};

/** An instant read on the London wall clock: its London year, and the minutes since 1970-01-01 00:00 on that clock. */
export type LondonWallClock = { year: number; minutes: number; };

/** What finishing an absence is decided from: the arguments, and the edition's day. */
export type AbsenceFinish = { argv: string[]; day: string; };

/** What posting the absence comment is made with: the day, the issue, whether it is the reminder, and the gh call. */
export type AbsencePosting = { day: string; issue: string; reminder: boolean; run?: GhRun; };

/** The record as the working tree has it, and as `origin/main` has it. */
export type ReportedRecordInput = { localText: string | null; remote: RemoteSummary; };

/** The summary's check as the working tree and `origin/main` have it, for one edition's day. */
export type SummaryVerdictInput = {
  day: string; present: boolean; localText: string; remote: RemoteSummary;
};

/** The summary's check once `origin/main` is known to carry one, with the same reads as the verdict. */
export type SummaryOnMainInput = {
  day: string; present: boolean; localText: string; remote: RemoteSummary;
};

/** Reads a file of the record by its path relative to the checkout, or answers null when it has none. */
export type RecordReader = (relativePath: string) => string | null;
