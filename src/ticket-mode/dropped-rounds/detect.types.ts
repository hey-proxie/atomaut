import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { RunEvent } from "../queue/run-log.ts";
import type { RoundCause } from "../queue/run-log.types.ts";

/** A round the run log has, as the log writes it. */
export type Round = Extract<RunEvent, { kind: "round" }>;

/** A round the log dropped, as the log writes it. */
export type Dropped = Extract<RunEvent, { kind: "round-dropped" }>;

/** What a dropped round was to do: the cause, and the first line of what was asked, or null when the log has none. */
export type Asked = Readonly<{ cause: RoundCause; reason: string | null }>;

/** Where the whole text of what was asked is, for a ticket's key. */
export type WhereOf = (key: string) => string;

/** The board's view a held decision is read with: the time now, and the run's entry, if it has one. */
export type HeldBoard = Readonly<{ entry: Entry | undefined; now: number }>;

/** A signal's words and its dates: the ticket's key, the reason it is not done, when it was since, and the target it ends. */
export type SignalItem = Readonly<{ key: string; reason: string; since: number; target: string }>;

/** A round as the tests read it: whether it answers only the checks, a conflict or a queue removal. */
export type StateOnlyRound = Readonly<{ stateOnly: boolean }>;
