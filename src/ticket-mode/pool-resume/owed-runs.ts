/**
 * The runs a boot or a herdr restart still owes a resume (HEY-357), by ticket key, as `restarts.json` keeps them: the board resumes them one pass at a time, and an instance that is replaced in between would
 * otherwise read its own start and leave a run waiting on a shell the boot killed. The same record keeps the one reviewer look such a restart owes until that look ends (HEY-382). The record's reads and writes are `restart-reading.ts`; here is who is owed and when that ends. PURE.
 */
import { type Entry, type ResumeNote } from "../queue/queue-entries-and-outcomes.ts";

/** Why this pass is a restart: the host booted, herdr's service started again, or this instance started. */
export type Restart = "boot" | "herdr" | "instance";

/** What a pass reads: which restart it comes after, or none, the runs a restart still owes a resume (HEY-357) and the reviewer look it still owes (HEY-382), this pass's included even when the record could not be written. */
export type RestartRead = Readonly<{ restart: Restart | null; owed: OwedRuns; reviewers?: OwedRun }>;

/** One owed run, or the owed reviewer look: the restart that owes it, and when the board read it. */
export type OwedRun = Readonly<{ restart: "boot" | "herdr"; at: number }>;

/** The owed runs, by ticket key. */
export type OwedRuns = Readonly<Record<string, OwedRun>>;

/**
 * A run a restart may resume: a live ticket run with no person at its terminal, and not held on the spent allowance or the login, whose own watch tells it to carry on.
 * @param entry The run's queue entry.
 */
export const restartable = (entry: Entry): boolean => entry.phase === "running" && entry.talk !== true && entry.allowance === undefined && entry.loginHeld === undefined;

/**
 * Whether `owed` still stands for `entry`: it may be resumed, and it is not a run of the ticket started after the restart was read.
 * @param entry The ticket's queue entry, when the queue holds one.
 * @param owed What the ticket is owed.
 */
export const stillOwed = (entry: Entry | undefined, owed: OwedRun): boolean => entry !== undefined && restartable(entry) && (entry.startedAt ?? 0) <= owed.at;

/**
 * What the run of `entry` is judged by: the restart that owes it, else this pass's own, and none when this pass is after no restart and owes it nothing.
 * @param read The restart this pass is after, and the runs owed one.
 * @param entry The run's queue entry.
 */
export function judgedBy(read: RestartRead, entry: Entry): Readonly<{ restart: Restart; owed?: OwedRun }> | null {
  const owed = read.owed[entry.ticket.key];
  if (owed !== undefined && stillOwed(entry, owed)) return { restart: owed.restart, owed };
  return read.restart === null ? null : { restart: read.restart };
}

/**
 * Whether the board's resume note says it has already prompted or started this run again since the restart `owed` was read for, or tried to and herdr refused.
 * @param resume The run's newest resume note, when it has one.
 * @param owed What the run is owed.
 */
export const resumedSince = (resume: ResumeNote | undefined, owed: OwedRun): resume is ResumeNote => resume?.after === "restart" && resume.at >= owed.at;

/**
 * Whether herdr refused the prompt the board sent for the restart `owed`, which it tries again only after a boot.
 * @param resume The run's newest resume note, when it has one.
 * @param owed What the run is owed.
 */
export const refusedSince = (resume: ResumeNote | undefined, owed: OwedRun): boolean => resumedSince(resume, owed) && resume.refused !== undefined;

/**
 * Whether a refused prompt is one the restart's own pass tries again: every one a boot owes, and after a herdr restart the wake of a background wait, which the idle watch leaves alone inside its `until`.
 * @param resume The run's newest resume note, when it has one.
 * @param owed What the run is owed.
 */
export const triedAgain = (resume: ResumeNote | undefined, owed: OwedRun): boolean => refusedSince(resume, owed) && (owed.restart === "boot" || resume?.restart !== undefined);

/**
 * The owed runs after `restart`: a boot owes every restartable run and replaces the list, a herdr start adds them, and one already owed for a boot stays owed for it. An instance's own start kills no pane, so it owes nothing new.
 * @param before The owed runs as the record held them.
 * @param read The restart this pass read, the queue's entries and the pass's clock.
 */
export function owedAfter(before: OwedRuns, read: Readonly<{ restart: Restart | null; entries: readonly Entry[]; at: number }>): OwedRuns {
  const { restart, entries, at } = read;
  if (restart !== "boot" && restart !== "herdr") return before;
  const owes = (key: string): OwedRun => ({ restart: before[key]?.restart === "boot" ? "boot" : restart, at });
  const fresh = Object.fromEntries(entries.filter(restartable).map((entry) => [entry.ticket.key, restart === "boot" ? { restart, at } : owes(entry.ticket.key)]));
  return restart === "boot" ? fresh : { ...before, ...fresh };
}

/**
 * The owed runs without `keys`.
 * @param owed The owed runs.
 * @param keys The keys that are settled.
 */
export const without = (owed: OwedRuns, keys: readonly string[]): OwedRuns => Object.fromEntries(Object.entries(owed).filter(([key]) => !keys.includes(key)));
