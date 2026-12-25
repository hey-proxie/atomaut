import type { Wait } from "../wait-on/index.types.ts";

/** What ended a wait on a ticket (HEY-248): a person removed the relation (`unlink`), or added a decision to the ticket after the wait was declared (`decision`). */
export type ReleaseCause = "unlink" | "decision";

/** A ticket a stopped run no longer waits on (HEY-248): its key, what ended the wait, and when. */
export type ReleasedWait = Readonly<{ key: string; by: ReleaseCause; at: number }>;

/**
 * Set on a run the board stopped and queued again because its worker declared a wait on other tickets (A11-272): when, the tickets it is queued behind (`keys`), the other events the same note declared
 * (`others`, kept as a record: the resumed worker decides what of them still matters), and the tracker's state of each key the tracker does not list as a blocker yet, as last read (`states`, at `readAt`).
 * HEY-248: `recorded` holds the keys whose relation the board itself made as it stopped the run (the tracker did not list them before), `listed` the keys a read after the stop did list, and `released` the keys the
 * run no longer waits on, which left `keys`. The record stays, with no keys, once everything is released: a run that resumes its stopped session and is not planned again reads its presence ({@link resumesStoppedSession}).
 * Dropped when its round starts.
 */
export type StoppedForBlocker = Readonly<{
  at: number; keys: readonly string[]; others: readonly Wait[]; states?: Readonly<Record<string, string>>; readAt?: number;
  recorded?: readonly string[]; listed?: readonly string[]; released?: readonly ReleasedWait[];
}>;

/** The tickets a stopped run is queued behind, and the other events its note declared. */
export type BlockerWait = Pick<StoppedForBlocker, "keys" | "others">;

/** What lets go of a wait (HEY-248): the run `key`'s keys `blockers` (all it waits on when null) end `by` a cause, noted at `now`. */
export type Release = Readonly<{ key: string; blockers: readonly string[] | null; by: ReleaseCause; now: number }>;

/** What a read of a stopped run's blockers found: the keys the tracker lists now (`found`), and when it was read (`at`). */
export type BlockersRead = Readonly<{ found: readonly string[]; at: number }>;

/** When a blocked ticket is requeued: the session it resumes, if any, and the states it recorded. */
export type BlockerRequeueAt = Readonly<{ now: number; session?: string; recorded?: readonly string[] }>;

/** The states of the blockers read when a ticket stopped for them, and when. */
export type StoppedStatesAt = { states: ReadonlyMap<string, string>; now: number };
