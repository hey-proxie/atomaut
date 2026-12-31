import type { Wait } from "../host-pressure/pool-fit.types.ts";
import type { Ledger, WaitingAsk } from "../jobserver/index.types.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { KeptBox } from "../wait-on/box-wait.types.ts";
import type { Wait as DeclaredWait } from "../wait-on/index.types.ts";

/** What the host is short of for a start. */
export type Short = "cores" | "memory";

/** The fit answers of one pass so far, by run: null for a run it admitted, else why it was refused. */
export type Asked = ReadonlyMap<string, Wait | null>;

/**
 * What the filled starts of a pass are judged against: the queue, the budget's leases and waiting asks, whether a run is filled, whether a queued ticket could take a place (asked only when nothing else holds the start), the places
 * `kept` for runs just planned, and what the pass has `asked` so far, which grows while it runs.
 */
export type GiveWayWorld = Readonly<{ queue: Queue; ledger: Ledger; waiting: readonly WaitingAsk[]; isFilled: (entry: Entry) => boolean; canPlace: (entry: Entry) => boolean; asked: Asked; kept: number }>;

/** What says which filled runs hold a place: whether a run is filled, and what the pass has asked so far. */
export type FilledAsked = Readonly<{ isFilled: (entry: Entry) => boolean; asked: Asked }>;

/** A `world` as one pass reads it: the units that hold a lease, the first waiting ask of each unit, the tickets `near` enough to hold a start, and the places asked about, by key. */
export type GiveWayPass = Readonly<{ world: GiveWayWorld; leases: ReadonlySet<string>; asks: ReadonlyMap<string | null, WaitingAsk>; near: readonly Entry[]; places: Map<string, boolean> }>;

/** A person's run that waits for boxes: its name, and the boxes it names, or null when any box may be the one it takes. */
export type BoxAsk = Readonly<{ who: string; boxes: readonly string[] | null }>;

/** What a filled run's wait is judged with: the boxes other runs were given, what the people's runs ask, and the time. */
export type FilledJudging = Readonly<{ given: readonly KeptBox[]; asks: readonly BoxAsk[]; at: number }>;

/** Whether the run of an entry is filled. */
export type IsFilled = (entry: Entry) => boolean;

/** Whether the board's last read of a run's fleet job found it ended. */
export type IsJobOver = (entry: Entry, job: DeclaredWait) => boolean;

/** Works out an answer not yet remembered. */
export type Question = () => boolean;

/** The line a filled start gets for an entry, or null when it gets none. */
export type LineOf = (entry: Entry) => string | null;

/** Whether a queued ticket could take a place now. */
export type HasPlace = (entry: Entry) => boolean;
