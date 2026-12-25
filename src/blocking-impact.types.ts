import { type Held, type Ref, type Resolver, type Shelved } from "./blocking-impact/shelving-references.ts";
import { type DeadlockMove, type BrokenDeadlock, type Deadlock, type DeadlockEpisode, type Sighting } from "./readings/b4-cycle.ts";
import { type Incident, type PullRequestState } from "./blocking-impact/gate-messages.ts";
import type { BlockingRecord, Episode, Holding } from "./index.types.ts";
import type { recordFailure } from "./failures/failure-ledger.ts";

/** The effects a tick goes through: the record's file, the row comments, the failure ledger and the log. Each is optional, and the defaults make the real ones. */
export type BlockingIo = {
  read?: (path: string) => string; write?: (path: string, text: string) => void;
  /** `repository` is the keyed tracker the row is in; absent for the home tracker's. */
  comment?: (row: number, body: string, repository?: string) => void; record?: typeof recordFailure; log?: (line: string) => void;
};

/** `minutes` is the time since the previous tick that this sample stands for, so a sample's row-minutes are `rows * minutes`. */
export type Sample = { at: number; holder: string; row: number | null; rows: number; minutes: number };

/** A tick's inputs: the shelvings, how their references resolve, the state directory and the time, with the effects. */
export type BlockingTickInput = { blocked: Shelved[]; resolve: Resolver; stateDir: string; now: number } & BlockingIo;

export type TickInput = { blocked: Shelved[]; resolve: Resolver; stateDir: string; now: number; io: Required<BlockingIo> };

export type TickStep = { incidents: Incident[]; escalations: Incident[]; moves: DeadlockMove[]; kept: boolean };

export type Due = { incidents: Incident[]; escalations: Incident[] };

/** What a tick logs of its readings: the cycles read, the holders' counts and the episodes open. */
export interface TickReadings { sightings: Sighting[]; holdings: Map<string, Holding>; unattributed: number; episodes: Record<string, Episode>; io: Required<BlockingIo> }

/** The incidents of a tick, and where their ledger and row writes go. */
export interface IncidentRaising { incidents: Incident[]; kept: boolean; stateDir: string; now: number; io: Required<BlockingIo> }

/** A tick's inputs with the escalations and circular waits it made, which become orders when the record is kept. */
export type KeptOrdersInput = TickInput & { escalations: Incident[]; moves: DeadlockMove[] };

/** An escalation's effects, and the pull request its holder shelves behind. */
export interface EscalationRaising { io: Required<BlockingIo>; pullRequest: PullRequestState | undefined }

/** Where a ledger event goes: the failure ledger's file, the time, and the effects. */
export interface LedgerSeams { logPath: string; now: number; io: Required<BlockingIo> }

/** The episodes and the shelvings nobody is known to hold, as the log lines report them. */
export interface UnattributedReadings { episodes: Record<string, Episode>; unattributed: number }

/** The time of a tick and each holder's count in it. */
export interface TickHoldings { now: number; holdings: Map<string, Holding> }

/** The next record of a tick, and the incidents and escalations it makes due. */
export interface AdvanceResult { record: BlockingRecord; incidents: Incident[]; escalations: Incident[] }

/** An episode checked at the time of a tick, with its holder. */
export interface EpisodeCheck { holder: string; episode: Episode; now: number }

/** The episodes of a tick: the time, each holder's count, and whether the record before it was continuous. */
export interface NextEpisodesInput { now: number; holdings: Map<string, Holding>; continuous: boolean }

/** Where a shelving's reference is held, or null when nobody holds it. */
export type HeldResolver = (ref: Ref) => Held | null;

/** The holders' counts of a tick, and the shelvings that name no holder. */
export interface HoldingsResult { holdings: Map<string, Holding>; unattributed: number }

/** One shelving placed into the holders' counts of a tick. */
export interface HoldOneInput { shelving: Shelved; resolve: HeldResolver; named: ReadonlySet<number | string>; holdings: Map<string, Holding> }

/** A deadlock, with the tracker it is in when that is not the home one. */
export type TrackedDeadlock = Deadlock & { repo?: string };

/** A pull request a shelving names, and the rows it closes. */
export interface NamedPullRequest { pr: string; closes: number[] }

/** The cycles a tick read, by key, and the ones it stopped reading. */
export interface DeadlockCycles { episodes: Record<string, DeadlockEpisode>; broken: BrokenDeadlock[] }

/** The record of the last tick, and the time of this one. */
export interface RecordTick { previous: BlockingRecord | null; now: number }

/** A circular wait that is escalated to its holder. */
export type DeadlockEscalation = Extract<DeadlockMove, { kind: "escalate" }>;

/** A circular wait's rows: the sighting, and the body of the comment written on each held row. */
export interface DeadlockRows { deadlock: Sighting; body: string; io: Required<BlockingIo> }

/** What one run of ticks over the same shelvings leaves: the last record, and every incident the ticks raised. */
export interface RunOutcome { record: BlockingRecord | null; incidents: Incident[] }

/** The session a claimed row or a pull request is placed under, when it has one. */
export interface SessionHolder { session?: string }

/** The pull requests a shelving closes, when the item names any. */
export interface ClosingPr { closes?: number[] }
