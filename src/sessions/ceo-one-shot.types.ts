import type { writeStandIn } from "../row-claim/lane-stand-in.ts";
import type { SpawnClaimer } from "../wake/pull-request-spawn-orders/spawn-seams.types.ts";
/** A row and the tracker it is in, as `wake.ts`'s `RowRef`: `key` is `""` for the first tracker. */
export type OneShotRow = { key: string; number: number; };
/** What the spawn path asks of a one-shot run. */
export type OneShot = {
  /** Why this order must not start a seat now, or `null`. Asked before the claim and before any pane exists. */
  hold: (row: OneShotRow, seat: string, live: readonly { label: string; }[]) => string | null;
  /** Record that `seat` was spawned for `row` as the lane's one-shot: what `laneReason` honours (#947). Called before the claim, and only for a one-shot order. */
  stand: (row: OneShotRow, seat: string) => void;
  /** Take that record back, for a spawn that was refused or failed after {@link OneShot.stand}. */
  forget: (row: OneShotRow, seat: string) => void;
};
/** What one one-shot lane is: its flag, the owner whose ready rows it converts, its causes and the brief its seat reads. */
export type OneShotLane = {
  /** The log line's prefix, as `ceo-one-shot`. */
  tag: string;
  /** The flag's key in the host declaration, as `workers.ceoOneShot`. Exactly `true` turns the lane on. */
  flag: string;
  /**
   * The session the gate addresses the lane's ready rows to, and the `owner` of its stand-in records.
   * Its records name a seat that was spawned, so a standing session of the same name is still refused by `laneReason`.
   */
  owner: string;
  /** The lane's one-shot causes: a SIBLING of `wake.ts`'s `SPAWN_CAUSES`, never a member of it. */
  causes: readonly string[];
  /** The role brief the spawned seat is sent to read; one of `SPAWN_BRIEF_ROLES`. */
  briefRole: string;
};
/** The seams {@link createOneShot} takes: the row's reader, and where the records live, the clock and the writer, which a test passes in. */
export type CreateOptions = {
  readRow: (row: number, key?: string) => { body: string; };
  path?: string; now?: () => number; write?: typeof writeStandIn;
};
/** The seams {@link oneShotClaimer} takes: the row an order is about, and the labels present now. */
export type ClaimerOptions = { rowOf: (order: { causeKey: string; }) => OneShotRow | null; live: readonly { label: string; }[]; };
/** The fields of an order a one-shot lane reads: its session and its cause. */
export type OrderLike = { session: string; cause?: string; };
/** The options of one lane's withOneShot: the flag's reading and which orders are admitted. */
export type WithOneShotOptions<T> = { enabled?: () => boolean; admits?: (order: T) => boolean; };
/** The seams the lane flag reader takes: the host file, how it is read, and where a line goes. */
export type LaneFlagOptions = { path?: string; read?: (path: string) => string; log?: (line: string) => void; };
/** What a one-shot claim is guarded by: the owner, the spawn path's claimer and the lane's one-shot guard. */
export type ClaimGuard = ClaimerOptions & { owner: string; inner: SpawnClaimer; oneShot: OneShot; };
/** The seams of one lane's hold, stand and forget: its owner, brief, row reader, records and clock. */
export type Seams = { owner: string; briefRole: string; readRow: CreateOptions["readRow"]; path: string; now: () => number; write: typeof writeStandIn; };
/** One question to hold: the row, the seat and the labels live now. */
export type HoldCall = { row: OneShotRow; seat: string; live: readonly { label: string; }[]; };
/** A hold question with the row's body read. */
export type HoldReason = HoldCall & { body: string; };
/** What the spawn path asks of a ceo one-shot run. */
export type CeoOneShot = OneShot;
/** A lane and the causes it converts. */
export type LaneAndCauses = { lane: OneShotLane; causes: readonly string[]; };
/** The spawn path's claimer and the lane's one-shot guard, either of which may be missing. */
export type ClaimerSeams = { inner: SpawnClaimer | undefined; oneShot: OneShot | undefined; };
/** A claim that was refused, and why. */
export type ClaimRefusal = { refusal: string };
/** A row's body as read, or the refusal that says it could not be read. */
export type RowBodyOrRefusal = { body: string; } | { refusal: string; };
/** A host declaration as it was parsed. */
export type DeclaredValue = { value: unknown; };
/** Where a declaration is read from, how it is read, and how a line is said. */
export type DeclaredReadSeams = { path: string; read: (path: string) => string; say: (line: string) => void; };
/** Takes one line of diagnostic text. */
export type LineSink = (line: string) => void;
/** Reads a row's body by its number and, for a tracker other than the first, its key. */
export type RowReader = (row: number, key?: string) => { body: string; };
/** The tree's root files, as isPathRow takes them. */
export type RootFilesOption = { rootFiles?: Set<string> };
/** The gate of one lane's withOneShot: whether the lane is on, and which of its orders are admitted. */
export type LaneGate<T> = { enabled: () => boolean; admits?: (order: T) => boolean; };
/** The options of withCeoOneShot: the flag's reading, and the questions a row must answer to be converted. */
export type WithCeoOneShotOptions<T> = { enabled?: () => boolean; rowOf?: (order: T) => OneShotRow | null; readRow?: RowReader; rootFiles?: Set<string>; };
/** The questions a row must answer for one order to be converted to a path run. */
export type PathRowSeams<T> = { rowOf?: (order: T) => OneShotRow | null; readRow?: RowReader; rootFiles?: Set<string>; };

/** What createCeoOneShot returns: a one-shot run for the ceo lane. */
export type CeoOneShotFactory = (options: CreateOptions) => CeoOneShot;

/** The fields a record check reads: whether the lane is on in the transform, and the record's path. */
export type RecordCheck = { enabledInTransform: boolean; path: string; };
