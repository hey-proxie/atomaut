/**
 * Types of `update-drain.ts`: the drain record an update writes while it waits for live runs, and what the drain file holds when it is read.
 */

/** The drain record: the release waited for, when the drain began, its deadline, and the runs stopped at it. */
export type DrainRecord = Readonly<{
  /** The release being waited for, `v0.280.0`. */
  target: string;
  /** When the drain began, ISO. */
  since: string;
  /** `since` + `tickets.updateMaxDeferHours`, ISO: the live runs are stopped and re-queued once it has passed. */
  deadline: string;
  /** Set by the instance when it stopped and re-queued the live runs at the deadline, ISO. */
  forcedAt?: string;
  /** The keys of the runs it stopped, set with `forcedAt`. */
  stopped: readonly string[];
}>;

/** What the drain file holds: no drain, a drain, or a file that cannot be read (never taken for no drain). */
export type Drain = Readonly<{ kind: "none" }> | Readonly<{ kind: "draining"; record: DrainRecord }> | Readonly<{ kind: "unreadable"; why: string }>;

/** The options of a drain test's install: whether its breaking release is the one that waits. */
export type InstalledOptions = { breaking?: boolean };
