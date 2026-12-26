import type { BoardFacts, Finding } from "../board-truth-audit/board-truth-shapes.types.ts";
import type { readProseFacts } from "../board-truth-audit/board-facts-reading.ts";
import type { GhRun } from "./board-data.types.ts";

/** A question's reader: the findings it asks of the board's facts. */
export type QuestionAsk = (facts: BoardFacts) => Finding[];

/** Whether the facts a question needs were read, so the question can be asked. */
export type QuestionRead = (facts: BoardFacts) => boolean;

/** One question in a reader table: its name, what it asks, and whether the facts it needs were read. */
export type QuestionEntry = [string, QuestionAsk, QuestionRead];

/** One tracker's answers to the questions it was asked. */
export type TrackerAudit = { findings: Finding[]; unread: string[]; filing: number; merging: number; };

/** A keyed tracker's answers, with the questions it is not asked on purpose. */
export type KeyedTrackerAudit = TrackerAudit & { notAsked: string[]; };

/** The whole audit: the findings, the questions not read, the rows excused as filing or merging, and the keyed-tracker questions not asked. */
export type TruthAudit = {
  findings: Finding[]; unread: string[]; filing: number; merging: number; notAsked?: string[];
};

/** The audit a day's table is posted from, or none when it was not made. */
export type DayTableAudit = { findings: Finding[]; unread: string[]; } | null;

/** What a day's table is posted with: the audit, the day, the tracker and the gh call, and the clock and comment reader. */
export type DayTableOptions = {
  audit: DayTableAudit; day: string; repo: string; run?: GhRun; now?: number;
  readProse?: typeof readProseFacts;
};

/** What became of a day's table: posted, already on the record, not read in full, or no audit to post. */
export type DayTableOutcome = "posted" | "already-posted" | "unread" | "no-audit";

/** The check that a day's table is already on the record: the tracker, the day, and the gh call. */
export type TablePostedCheck = { repo: string; day: string; run: GhRun; };

/** The table's content: the findings, the questions not read, and the counts excused as filing or merging, with the questions not asked. */
export type TruthTable = {
  findings: Finding[]; unread: string[]; filing?: number; merging?: number; notAsked?: string[];
};
