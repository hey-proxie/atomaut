/** Types of `seen.ts`: what `check_in` and the monitoring figures are told of triage. */
import type { HeldCounts } from "../../../board-filing/into-ticket/into-ticket.types.ts";
import type { TriageRun, TriageRunState } from "../../../queue-store/triage-runs.types.ts";
import type { TriageSettings } from "../../../settings/index.types.ts";

/** Where triage is read: the board's state directory, its triage settings and the time. */
export type SeenAsk = Readonly<{ stateDir: string; settings: TriageSettings | undefined; now: number }>;

/** Whether the board acts on what triage finds, and the time. */
export type SeenAt = Readonly<{ act: boolean; now: number }>;

/** Where a line of the board's log goes. */
export type SaysLine = (line: string) => void;

/** The part of {@link TriageSeen} of a board whose triage is on. */
export type TriageOn = Extract<TriageSeen, { state: "on" }>;

/** A run as a test records it: the notes it judged, those it closed and what differs. */
export type RecordedAsk = Readonly<{ notes: number; closed?: readonly string[]; over?: Partial<TriageRun> }>;

/** What a test reads of triage: `check_in`'s line and the figures of the notes. */
export type Told = Readonly<{ line: string | undefined; notes: readonly unknown[] }>;

/** A figure as the tests read it: its name, its result when it has one, and its value. */
export type SeenFigure = readonly [string, ...(string | number)[]];

/**
 * One run as it is told. The counts are of notes: those filed and closed, or, with `act` off, those it would have filed and closed. A run that has not ended with a result has none.
 */
export type RunSeen = Readonly<{
  at: number; state: TriageRunState; hasCounts: boolean; isActed: boolean; filed: number; closed: number; tickets: readonly string[]; failures: readonly string[]; reason?: string;
}>;

/** A note left to the owner, and what would settle it. */
export type OwnerNote = Readonly<{ id: string; title: string; settles: string }>;

/** A note triage closed, or would close, with its proof. */
export type ClosedNote = Readonly<{ id: string; title: string; proof: string }>;

/** What triage has to say: off, without a goal, unreadable, or on with its last run, the last good one and the notes. */
export type TriageSeen =
  | Readonly<{ state: "off" }>
  | Readonly<{ state: "no-goal" }>
  | Readonly<{ state: "unread"; failure: string }>
  | Readonly<{ state: "on"; last: RunSeen | null; good: RunSeen | null; forOwner: readonly OwnerNote[]; closed: readonly ClosedNote[]; wouldClose: readonly ClosedNote[] }>;

/** What the monitoring figures of triage are made of. */
export type TriageFigureReads = Readonly<{ held: HeldCounts; seen: TriageSeen }>;
