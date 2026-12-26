/** The types of wake-placement.ts. */
import type { Instance, MergedRow, PullRequest, RowReading, RowRef, SessionWake, TrackerRef, Transcript } from "./index.types.ts";

/** The wakes of each session, by session name. */
export type WakesBySession = { wakes: Map<string, SessionWake[]>; };

/** The role a session played on a row: a worker of it, or a reviewer of its pull request. */
export type WakeRole = "worker" | "reviewer";

/** A wake the placement could not put on a merged row, and the reason. */
export type UnplacedWake = { wake: SessionWake; reason: string; };

/** Why a wake is not placed on a row. */
export type PlacementRefusal = { reason: string; };

/** Where a wake was placed: the merged row, and the role its session played there. */
export type PlacedOnRow = { row: RowRef; as: WakeRole; };

/** The result of placing a wake: the row it is on, or the reason it is not. */
export type PlacementResult = PlacedOnRow | PlacementRefusal;

/** The row a worker's wake belongs to, or the reason it belongs to none. */
export type WorkerRowResult = { row: RowRef; } | PlacementRefusal;

/** The facts a wake is placed among. */
export type PlacementContext = { session: string; instances: Instance[]; claimedAt: Map<RowRef, number | null>; rows: MergedRow[]; pulls: PullRequest[]; rowRepo: string; trackers: TrackerRef[]; };

/** The facts a reviewer's wake is placed among. */
export type ReviewerPlacementContext = { rows: MergedRow[]; pulls: PullRequest[]; trackers: TrackerRef[]; };

/** The pull request a reviewer's session reviewed, by its repository and number. */
export type ReviewedPullRequest = { repo: string; number: number; };

/** Everything the placement reads: the window, the sessions' wakes, the instances, the rows, and the trackers. */
export type PlacementInput = { window: { from: number; to: number; }; bySession: WakesBySession; instances: Instance[]; claimedAt: Map<RowRef, number | null>; rows: MergedRow[]; pulls: PullRequest[]; rowRepo: string; trackers: TrackerRef[]; readings: Map<RowRef, RowReading>; };

/** One placement: the input, the session and wake placed, and the list the unplaced wakes go in. */
export type PlacedWakeInput = PlacementInput & { session: string; wake: SessionWake; remainder: UnplacedWake[]; };

/** The inputs of the empty reading of every row. */
export type EmptyReadingsInput = { rows: MergedRow[]; instances: Instance[]; bySession: WakesBySession; transcripts: Transcript[]; };

/** The inputs of the empty reading of one row: its claimants, the wakes of each session, and the transcripts read. */
export type EmptyReadingInput = { row: MergedRow; claimants: Instance[]; bySession: WakesBySession; transcripts: Transcript[]; };

/** The inputs of counting a wake into a row's reading. */
export type WithWakeInput = { reading: RowReading; wake: SessionWake; row: MergedRow | undefined; as: WakeRole; };

