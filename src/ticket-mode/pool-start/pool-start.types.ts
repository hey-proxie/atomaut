import type { PoolContext } from "../pool/pool-context.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { DueShortRuns } from "../short-run-turn/start.types.ts";
import type { Wait } from "../host-pressure/pool-fit.types.ts";

/** The load and cores of the host, and the time, of one pass that starts runs. */
export type PassBoard = Readonly<{ load: number; cores: number; at: number }>;

/** The ticket runs a pass has begun opening: their keys, and the openings it is waiting for. */
export type OpeningState = { begun: Set<string>; opening: Promise<void>[] };

/** What the choice of ticket runs to start is made from: the pool, the host's load and cores, the time, and the due short runs. */
export type ChosenRunsArguments = Readonly<{ context: PoolContext; load: number; cores: number; at: number; short: DueShortRuns }>;

/** One run being opened in a pass: its pool, the run, the starts of the pass, the openings so far, and the rounds it waits for. */
export type RunOpening = Readonly<{ context: PoolContext; entry: Entry; starts: readonly Entry[]; state: OpeningState; rounds: Promise<void> }>;

/** The action that holds a pass, given when the pass is stopped or waits. */
export type PassHold = () => void;

/** The runs a pass chose to start, and the ticket runs that do not fit the host, with why each does not. */
export type ChosenRuns = { starts: Entry[]; unfit: ReadonlyMap<string, Wait> };
