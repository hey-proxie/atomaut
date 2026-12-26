import type { appendFileSync, writeFileSync } from "node:fs";

/** One line of the ledger, read back: its kind, when it happened in epoch ms, and its ref. */
export type FailureEntry = { classKey: string, at: number, ref: string };

/** One event a tick saw: its kind, its ref, and when it happened (absent means the tick's own `now`, so an event dated by its source carries its own). */
export type FailureEvent = { classKey: string, ref: string, at?: number };

/** What recording did: how many lines were appended, how many were already logged, and the refusal, if any. */
export type RecordResult = { appended: number, skipped: number, refused: string | null };

/** The seams of the ledger: the appender, the reader and the reporter, each defaulting to the live one. */
export type LedgerIo = { append?: typeof appendFileSync, read?: (path: string) => string, report?: (line: string) => void };

/** The look-back window of a repeat count, and the instant it ends at (absent means the newest entry's time). */
export type RepeatWindow = { windowMs: number, now?: number };

/** One kind seen with two or more distinct refs: its kind and the refs, newest last. */
export type KindRepeat = { classKey: string, refs: string[] };

/** The inputs of recording a tick's events: the ledger's file, the events, the tick's time and the seams. */
export type RecordFailuresOptions = { logPath: string, events: FailureEvent[], now: number } & LedgerIo;

/** The inputs of recording one event: the ledger's file, its kind, its ref, its time and the seams. */
export type RecordFailureOptions = { logPath: string, classKey: string, ref: string, now: number } & Pick<LedgerIo, "append" | "report">;

/** The kind and ref of one event, as the ledger writes them. */
export type FailureRef = { classKey: string, ref: string };

/** What `trunk-red.ts`'s `readTrunkRed` says of a red, as far as the ledger reads it. */
export type TrunkRedFacts = { url?: string, runId?: number, repo?: string, failedJobs?: string[], leg?: string };

/**
 * `readTrunkRed`'s three answers, which the ledger must keep apart: the red itself; `null`, `main` READ and not red (a green, which ends a standing red); and `undefined`, NOT READ
 * (a refused call, no completed verdict run yet, a green run whose jobs could not be read, or a scope with no code repository), which says nothing and so changes nothing.
 */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- readTrunkRed gives null for a main read and not red and undefined for one not read, and the ledger ends a standing red on the first only
export type TrunkReading = TrunkRedFacts | null | undefined;

/** One repository's STANDING red: the run that opened it (the ref its ledger line points at) and the failed jobs it is made of, sorted. */
export type MainRedEpisode = { ref: string, jobs: string[] };

/** The readings of each repository's `main` this tick, with the red each one read. */
export type RepositoryReading = { repo: string | undefined, red: TrunkReading };

/** The inputs of reading the standing reds against this tick: the file they are kept in, the readings, and the seams. */
export type MainRedReadingsOptions = { episodesPath: string, readings: RepositoryReading[] } & Pick<LedgerIo, "read" | "report"> & { write?: typeof writeFileSync };

/** The standing reds after a tick: each repository's red, and the events the tick records. */
export type EpisodeSettlement = { episodes: Record<string, MainRedEpisode>, events: FailureEvent[] };

/** The inputs of saving the standing reds when they changed. */
export type SaveEpisodesOptions = { episodesPath: string, before: Record<string, MainRedEpisode>, after: Record<string, MainRedEpisode>, write: typeof writeFileSync, report: (line: string) => void };

/** The inputs of writing the standing reds' file. */
export type StandingRedsWrite = { episodesPath: string, text: string, write: typeof writeFileSync, report: (line: string) => void };

/** What reading the standing reds against this tick gives: the events to record, and the commit to call once they are written. */
export type MainRedReadings = { events: FailureEvent[], commit: () => void };

/** What one repository's reading gives: the events to record, and the red standing after it (null for none). */
export type MainRedEvents = { events: FailureEvent[], open: MainRedEpisode | null };

/** The body of a test that runs in a scratch directory: the directory, and the ledger's path inside it. */
export type ScratchBody = (directory: string, logPath: string) => void;

/** The readings a test hands the tick: the home repository's red, the keyed repositories' readings, and the time. */
export type LedgerAfterSeen = { trunkRed?: any; keyedTrunkReds?: { repo: string | undefined, red: any }[]; now?: number };

/** A run of code while the standing stderr is redirected into a list. */
export type RunWithStderr = () => void;
