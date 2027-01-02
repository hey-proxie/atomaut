/**
 * Types of the competition as the board runs it: what a queued run carries, and what the board starts and reads it with.
 */
import type { PoolContext } from "../../pool/pool-context.types.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import type { CompetitiveSettings } from "../../settings/index.types.ts";
import type { Result } from "../competition.types.ts";

/** What a queued run carries while its two builds compete: the plan step, the folder of the record, how often the stage was started and what it is doing. */
export type Competing = Readonly<{ step: number; folder: string; since: number; starts: number; checkedAt?: number; doing: string }>;

/** What one competition used, the loser's included, and how it ended. */
export type CompetitionCost = Readonly<{ result: Result["kind"]; usd: number; tokens: number; ms: number }>;

/** What a run keeps of the competition it had: its step and folder, and whether an outcome record already holds its cost. */
export type Competed = CompetitionCost & Readonly<{ step: number; folder: string; isCounted?: true }>;

/** One stage to start: the ticket, its folder, the request file and the minutes the competition may take. */
export type StageLaunch = Readonly<{ key: string; ticketDir: string; request: string; minutes: number }>;

/** The stage's process, owned by its ticket: it outlives a restart of the board. */
export type StageProcess = Readonly<{
  start: (launch: StageLaunch) => Promise<void>;
  isLive: (key: string) => Promise<boolean>;
  /** Ends it with everything it started. One that has ended is left as it is. */
  stop: (key: string, directory: string) => Promise<void>;
}>;

/** What the board runs a competition with. Absent, as in every test that names none: no run competes. */
export type CompetitionSeams = Readonly<{
  /** `tickets.competitive` as the host file has it now. */
  setting: () => Promise<CompetitiveSettings | undefined>;
  stage: StageProcess;
}>;

/** One run on the board that is about to start, and what the board starts its competition with. */
export type Candidate = Readonly<{ context: PoolContext; entry: Entry; seams: CompetitionSeams }>;

/** A candidate whose setting is on: the limits it competes under. */
export type Taking = Candidate & Readonly<{ settings: CompetitiveSettings }>;

/** One run whose competition is under way. */
export type Watched = Candidate & Readonly<{ competing: Competing }>;

/** How a competition ended for the board: its kind and why, and what it used. */
export type Ended = Readonly<{ result: Result; cost: Omit<CompetitionCost, "result"> }>;

/** What a run is chosen by: its current plan's text, null with none, and how its earlier runs ended, oldest first. */
export type Choosing = Readonly<{ plan: string | null; finals: readonly string[] }>;

/** One run a person is asked about: the pool, its ticket, when its competition began and what the run keeps of it. */
export type Asked = Readonly<{ context: PoolContext; key: string; since: number; competed: Competed }>;

/** The result of a competition that a candidate won. */
export type WinnerResult = Extract<Result, { kind: "winner" }>;

/** Whether the stage's process of a competition runs. */
export type Liveness = Readonly<{ isLive: boolean }>;
