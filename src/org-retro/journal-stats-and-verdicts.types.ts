import type { readJournal } from "./retro-window-and-journal-patterns.ts";
import type { IdleClaimIncident } from "../claims/idle-claim-incident.types.ts";
import type { Agent } from "../claims/idle-claimant.types.ts";
import type { readLedger as readHandFixLedger } from "../failures/hand-fix-ledger.ts";
import type { InertOptionReading } from "../failures/inert-option-incident.types.ts";
import type { MergedRowOpenIncident } from "../failures/merged-row-open-incident.types.ts";
import type { SafetyCheckDenialReading } from "../failures/safety-check-denial-incident.types.ts";
import type { readDora } from "../readings/dora.ts";
import type { UnderspecifiedReading } from "../spec-lint/underspecified-stops.types.ts";
import type { untieredReadyRows } from "../untiered-ready-rows.ts";
import type { unwaitedStockRows } from "../unwaited-stock-rows.ts";
import type { readMerged } from "./retro-window-and-journal-patterns.ts";
import type { IdleClaimedHours } from "./retro-window-and-journal-patterns.types.ts";
import type { RetroReads } from "./retro-read-seams.types.ts";
import type { Readings } from "./readings-file.types.ts";

/** One row of the one table of numbers the report trends: its id, its label, which way is better, and where its value comes from. */
export type NumberRow = { id: string; label: string; better: "lower" | "higher"; of: (report: any) => number | null; };

/** One open pull request as the red check reads say it: its number, its labels, and its check runs. */
/** One open pull request as the red-check reads take it: its number, its labels, and the fields the red judgement reads. */
export type OpenPull = { number: number; labels?: any[]; [field: string]: any; };


/** A check that failed, with the time it failed, in epoch ms. */
export type FailedCheck = { failedAt: number; };

/** A pull request whose checks are red, with how many minutes it has been red. */
export type BrokenRed = { number: number; minutes: number; };

/** A pull request held red on purpose, with who holds it and for how many minutes it has been red. */
export type HeldRed = { number: number; holders: string[]; minutes: number | null; };

/** How long each broken open pull request has been red: how many, the median minutes, the oldest, and the held ones. */
export type RedPrStats = { count: number; medianMinutes: number | null; oldest: BrokenRed | null; held: HeldRed[]; };

/** One transcript turn with the tokens it handled, and when it happened, in epoch ms. */
export type TokenTurn = { at: number; fresh: number; cacheRead: number; cacheWrite: number; output: number; thinking: number; };

/** The clock, the state folder and each read the retro report makes, each read defaulting to the real one. */
export type RetroClassesWhere = {
  now: number; stateDir: string; unit?: string; memory?: RetroReads; readHandFixes?: (now: number) => ReturnType<typeof readHandFixLedger>;
  readDoraReport?: (now: number) => ReturnType<typeof readDora> | null; readUnwaited?: (now: number) => ReturnType<typeof unwaitedStockRows>; readUntiered?: () => ReturnType<typeof untieredReadyRows>; readMergedRepositories?: (now: number) => ReturnType<typeof readMerged>;
  readAgentListing?: () => Agent[] | null; readIdleHours?: (now: number) => IdleClaimedHours | null; readOpenRowIncidents?: (now: number) => MergedRowOpenIncident[] | null;
  readInertOptionReading?: (now: number, recorded: string[]) => InertOptionReading | null; readDenials?: (now: number) => SafetyCheckDenialReading | null;
  readUnderspecifiedStops?: (now: number) => UnderspecifiedReading | null; readSharedRows?: () => any[] | null; readOpenPrs?: () => any[] | null; readUnitJournal?: typeof readJournal;
};

/** The journal figures the report is built from, as the reads made them. */
export type ReportReads = {
        // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- mergedRepositories left out is a project read the old way and null is a declaration that could not be read
        merged: any[] | null; mergedRepositories?: ReturnType<typeof readMerged> | null; openPrs: any[] | null; journal: string | null; ledger: string | null;
        // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- dora left out is a read nobody asked for (no block) and null is a refused one, which prints unknown
        turns: any[] | null; handFixes: ReturnType<typeof readHandFixLedger> | null; readings?: Readings; dora?: ReturnType<typeof readDora> | null;
        // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- readAll gives null for a refused read, and the report's tests leave a read out to say nobody made it
        unwaited?: ReturnType<typeof unwaitedStockRows> | null; untiered?: ReturnType<typeof untieredReadyRows> | null; failureLedger?: string | null; blockingRecord?: string | null; idleClaims?: IdleClaimIncident[] | null; idleClaimedHours?: IdleClaimedHours | null; mergedRowOpen?: MergedRowOpenIncident[] | null; inertOptions?: InertOptionReading | null; safetyDenials?: SafetyCheckDenialReading | null;
        // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- readAll gives null for a refused read, and the report's tests leave a read out to say nobody made it
        underspecified?: UnderspecifiedReading | null; closedSharedRows?: any[] | null; accountLimitLog?: string | null;
    };

/** The tokens the transcripts of a window hold: how many turns there were, and the tokens in all. */
export type TokenStats = { turns: number; total: number; };
