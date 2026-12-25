import type { buildReport, retroClasses } from "./org-retro/journal-stats-and-verdicts.ts";
import type { resumableDora } from "./org-retro/dora-reading-cache.ts";
import type { RetroReads } from "./org-retro/retro-window-and-journal-patterns.ts";
import type { untieredReadyRows } from "./untiered-ready-rows.ts";
import type { readRetroClasses, recordReading } from "./org-retro.ts";

/** A class the budget stopped before or inside, and how far the day's read got. */
export type ClassPending = { stopped: string; read: number; of: number; elapsedMs: number; /** Set when the class stopped INSIDE itself: the items it read of all it reached. */ files?: { read: number; of: number; }; };

/** Where a retrospective read is made: the time, the state directory and the memory the classes read from. */
export type RetroWhere = Parameters<typeof retroClasses>[0];

/** The inputs `buildReport` takes: the merged reads, the journal, the ledger and the rest of the day's reads. */
export type RetroReportInputs = Parameters<typeof buildReport>[0];

/** The report `buildReport` makes from its inputs. */
export type RetroReport = ReturnType<typeof buildReport>;

/** A DORA read the cache has not finished: how far it got, and what is owed. */
export type DoraPending = Extract<ReturnType<typeof resumableDora>, { complete: false; }>;

/** A read the budget or the DORA cache has not finished: what is still owed, and no report yet. */
export type PendingReads = { doraPending: DoraPending } | ClassPendingRead;

/** A read the budget has stopped: the class it stopped before, and how far the day got. */
export type ClassPendingRead = { classPending: ClassPending };

/** An error as the tick reads it: its message, when it has one. */
export type ThrownError = { message?: unknown };

/** Writes one line to standard error. */
export type LogLineWriter = (line: string) => void;

/** Reads the untiered ready rows, or `null` when they cannot be read. */
export type UntieredRowsReader = () => ReturnType<typeof untieredReadyRows> | null;

/** The seams the gate's whole contact with the retrospective is given, each optional. */
export type RetrospectiveTickSeams = {
  now?: number; stateDir?: string; log?: LogLineWriter; read?: (where: RetroWhere) => RetroReportInputs | PendingReads; readLedger?: (stateDirectory: string) => string | null;
  record?: typeof recordReading; readUntiered?: UntieredRowsReader;
};

/** The seams the daily pass is given: the gate's time, state directory, logger, reads and the reading's writer. */
export type DailyRetrospectiveSeams = { now: number; stateDir: string; log: LogLineWriter; read: (where: RetroWhere) => RetroReportInputs | PendingReads; readLedger: (stateDirectory: string) => string | null; record: typeof recordReading; };

/** One class of the day's retrospective, as `retroClasses` lists it. */
export type RetroClass = ReturnType<typeof retroClasses>[number];

/** The classes read so far for a date, and the memory keys they used. */
export type KeptClasses = { classes: Record<string, any>; used: string[]; };

/** The day's classes being read: where they are kept, what is kept, and the budget this tick has. */
export type RetroDay = {
  path: string; date: string; kept: KeptClasses; memory: RetroReads; stateDir: string;
  classes: ReturnType<typeof retroClasses>; budgetMs: number; clock: () => number;
};

/** The budget a tick reads under: the wall it may spend, and the clock that measures it. */
export type TickBudget = { budgetMs: number; clock: () => number; };

/** The options of `readRetroClasses`: the budget and the clock, both seams a test supplies. */
export type ReadRetroClassesOptions = { budgetMs?: number; clock?: () => number; };

/** The state directory, the time and the memory of one DORA read of the day. */
export type DoraReadWhere = { now: number; stateDir: string; memory?: RetroReads; };

/** The seams of `readWhenDoraIsRead`: the DORA options and the rest-of-the-report read. */
export type DoraReadSeams = { dora?: Partial<Parameters<typeof resumableDora>[0]>; readRest?: (where: RetroWhere) => ReturnType<typeof readRetroClasses>; };

/** The seams of the untiered-ready sweep: the state directory, the logger and the rows reader. */
export type UntieredSweepSeams = { stateDir: string; log: LogLineWriter; readUntiered: UntieredRowsReader; };

/** The reading a day keeps: its date, its numbers and the repositories the merged count covers. */
export type RetroReading = { stateDir: string; date: string; numbers: Record<string, number | null>; mergedRepositories?: string[]; };

/** An offer of the retrospective: its seams, the date, the memory and the report's inputs. */
export type RetrospectiveOffer = { seams: DailyRetrospectiveSeams; date: string; memory: RetroReads; inputs: RetroReportInputs; };

/** What the episodes of a built report are recorded from. */
export type EpisodeRecording = { stateDir: string; now: number; log: LogLineWriter; inputs: RetroReportInputs; report: RetroReport; };
