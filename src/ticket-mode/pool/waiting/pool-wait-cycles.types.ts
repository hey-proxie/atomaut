import type { WaitCycle, WaitEdge } from "../../board-view/wait-cycles.types.ts";
import type { createFakeTracker } from "../../../plugins/fakes/tracker.ts";
import type { Named } from "../../pool-settle/pool-settled-fixture.types.ts";

/** A cycle that was told: when, and the key of the ticket the comment is on. */
export type Told = Readonly<{ at: number; on: string }>;

/** A notice for the tracker: the cycle it is of, the ticket it is posted on, and its words. */
export type Notice = Readonly<{ id: string; on: string; body: string }>;

/** A notice the tracker refused, kept to be posted again, at most once a minute, even if its cycle has cleared since: the tracker is awaited on the tick, and a slow one is not asked on every pass. */
export type Refused = Readonly<{ notice: Notice; retryAt: number }>;

/**
 * What the board remembers of the cycles it told: the record on disk, the notices still to post, and the cycles it found while a release was unfinished (`awaiting`). A cycle can clear before its release is done: the
 * ticket a run waits on starts on the files the run still holds, and the cycle is gone, though the run is not.
 */
export type Ledger = { told: Map<string, Told>; pending: Map<string, Refused>; awaiting: Map<string, WaitCycle>; refusedLogged: Set<string> };

/** What a release of a cycle's runs did to it: the released runs, and the runs still unfinished. */
export type Outcome = Readonly<{ released: ReadonlySet<string>; remains: boolean }>;

/** One pass over the wait cycles: what was released and what is unfinished, the cycles found and the cycles left. */
export type Pass = Readonly<{ released: ReadonlySet<string>; unfinished: ReadonlySet<string>; found: ReadonlySet<string>; after: readonly WaitCycle[] }>;

/** Who is left to break a cycle: no one, the planner or a person. */
export type Left = "none" | "planner" | "person";

/** What a pass released and left unfinished, as the cycles are told of it. */
export type ReleaseGiven = { released: ReadonlySet<string>; unfinished: ReadonlySet<string> };

/** The cycles of a pass, before and after it, with what it released and left unfinished. */
export type PassParts = Readonly<{ before: readonly WaitCycle[]; released: ReadonlySet<string>; unfinished: ReadonlySet<string>; after: readonly WaitCycle[] }>;

/** A cycle due a notice, with the ledger that remembers it and the pass that found it. */
export type DueCycle = Readonly<{ ledger: Ledger; cycle: WaitCycle; pass: Pass }>;

/** A notice the tracker refused, with the ledger it is kept in and the error the tracker gave. */
export type RefusedNotice = Readonly<{ ledger: Ledger; notice: Notice; error: unknown }>;

/** The parts a cycle's notice is written from: the cycle, what its release did, who is left, the edges lifted and the seat. */
export type NoticeParts = Readonly<{ cycle: WaitCycle; outcome: Outcome; left: Left; lifted: readonly WaitEdge[]; seat: string | null }>;

/** The parts that say who is left to break a cycle: the cycle, what its release did and the edges lifted. */
export type LeftParts = Readonly<{ cycle: WaitCycle; outcome: Outcome; lifted: readonly WaitEdge[] }>;

/** The options an incident of the wait-cycle tests is built with: its files, its limit of tries and its tracker. */
export type IncidentOptions = Readonly<{ paths?: readonly string[]; max?: number; source?: ReturnType<typeof createFakeTracker>; settle?: (pool: Named) => Promise<void> }>;

/** The told record of the wait-cycle tests, by cycle, as the ledger file holds it. */
export type ToldCycles = Record<string, Pick<Told, "on">>;

/** The options of the wait-cycle tests that have blockers only: their limit of tries and their tickets. */
export type BlockersOptions = Readonly<{ max?: number; tickets?: Record<string, unknown> }>;
