import type { TicketPull, TicketUntil, Wait } from "../../wait-on/index.types.ts";
import type { Entry } from "../queue-entries-and-outcomes.ts";

/** What ended a wait on a ticket: a person removed the relation (`unlink`, HEY-248) or added a decision to the ticket after the wait was declared (`decision`), the `until` the worker wrote passed (`deadline`, HEY-557), or the pull request it waited for was opened or merged (`pullRequest`, HEY-557). */
export type ReleaseCause = "unlink" | "decision" | "deadline" | "pullRequest";

/** A ticket a stopped run no longer waits on (HEY-248): its key, what ended the wait, and when; `pull` is the pull request, when one ended it (HEY-557). */
export type ReleasedWait = Readonly<{ key: string; by: ReleaseCause; at: number; pull?: TicketPull }>;

/** A wait on a pull request of a ticket (HEY-557): opened or merged, and what had merged when the wait was first read, which does not count for it. Absent until a first read. */
export type PullWait = Readonly<{ until: Exclude<TicketUntil, "done">; mergedBefore?: readonly string[] }>;

/**
 * Set on a run the board stopped and queued again because its worker declared a wait on other tickets (A11-272): when, the tickets it is queued behind (`keys`), the other events the same note declared
 * (`others`, kept as a record: the resumed worker decides what of them still matters), and the tracker's state of each key the tracker does not list as a blocker yet, as last read (`states`, at `readAt`).
 * HEY-248: `recorded` holds the keys whose relation the board itself made as it stopped the run (the tracker did not list them before), `listed` the keys a read after the stop did list, and `released` the keys the
 * run no longer waits on, which left `keys`. The record stays, with no keys, once everything is released: a run that resumes its stopped session and is not planned again reads its presence ({@link resumesStoppedSession}).
 * HEY-557: `until` is the deadline the worker wrote (ms), which ends the wait on every key once it passes; with none, the wait lasts until the tickets are done. `pullWaits` holds, by key, the waits that end on a pull request
 * instead, and `pullsReadAt` when they were last read.
 * Dropped when its round starts.
 */
export type StoppedForBlocker = Readonly<{
  at: number; keys: readonly string[]; others: readonly Wait[]; until?: number; states?: Readonly<Record<string, string>>; readAt?: number;
  pullWaits?: Readonly<Record<string, PullWait>>; pullsReadAt?: number;
  recorded?: readonly string[]; listed?: readonly string[]; released?: readonly ReleasedWait[];
}>;

/** The tickets a stopped run is queued behind, and the other events its note declared. */
export type BlockerWait = Pick<StoppedForBlocker, "keys" | "others" | "until" | "pullWaits">;

/** What lets go of a wait (HEY-248): the run `key`'s keys `blockers` (all it waits on when null) end `by` a cause, noted at `now`. `unremoved` names those whose relation, made by the board, is still in the tracker, and `pull` the pull request that ended the wait (HEY-557). */
export type Release = Readonly<{ key: string; blockers: readonly string[] | null; by: ReleaseCause; now: number; unremoved?: readonly string[]; pull?: TicketPull }>;

/** The keys whose relation the board made for the stop that was recorded at `at` (HEY-557). */
export type MadeRelations = Readonly<{ at: number; recorded: readonly string[] }>;

/** What a read of a stopped run's blockers found: the keys the tracker lists now (`found`), and when it was read (`at`). */
export type BlockersRead = Readonly<{ found: readonly string[]; at: number }>;

/** When a blocked ticket is requeued: the session it resumes, if any, and the states it recorded. */
export type BlockerRequeueAt = Readonly<{ now: number; session?: string; recorded?: readonly string[] }>;

/** The states of the blockers read when a ticket stopped for them, and when. */
export type StoppedStatesAt = { states: ReadonlyMap<string, string>; now: number };

/** The keys a release let go of, and the release that did. */
export type FreedKeys = Readonly<{ freed: readonly string[]; release: Release }>;

/** A change to a stopped run's entry, undefined when there is nothing to change. */
export type StoppedRunChange = (target: Omit<Entry, "cycleRound">) => Omit<Entry, "cycleRound"> | undefined;

/** What a read of a stopped run's waits on pull requests found: what had merged at the first read of each key, for the stop recorded at `at`, and when it was read (`now`). */
export type PullBaselines = Readonly<{ at: number; mergedBefore: Readonly<Record<string, readonly string[]>>; now: number }>;
