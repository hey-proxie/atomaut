/** The parked runs of the watch: one whose agent works again resumes, one with a new outcome ends again, and one unreadable or gone is read again or unparked. */
// @ts-check

import { herdrRefusal } from "../pool/pool-herdr.ts";
import { log, missedAgain, missedByLook, runMembers, runPlace, updateEach } from "../pool/pool-state.ts";
import { settle } from "../pool-settle/pool-settle.ts";
import { markResumed, unpark } from "../queue/queue-transitions.ts";
import { closeWorkspaceLater } from "../pool/pool-close.ts";
import { join } from "node:path";
import { OUTCOME_FILE, STOP_COUNT_FILE } from "../worker-files/worker-files.ts";
import { existsSync, readFileSync, rmSync, statSync } from "node:fs";
import { markOutcomeStale, parseOutcome } from "../pool-settle/pool-outcome.ts";
import { isParked } from "../board-view/pull-status-and-notes.ts";
import type { Entry, WrittenOutcome } from "../queue/queue-entries-and-outcomes.ts";
import { proposedEdit } from "../queue/queue-entries-and-outcomes.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { isStoppedWorking } from "./run-state.ts";
import type { Listed } from "./run-state.types.ts";
import type { WatchOneParkedPr, UnparkedRunInput } from "./parked-runs.types.ts";

/**
 * A finished run that is not parked, whose outcome file the pool could not read (A11-118).
 * @param entry the run as the queue holds it
 */
const isUnreadable = (entry: Entry): boolean => entry.phase === "finished" && !isParked(entry) && entry.outcome?.kind === "needs-human" && entry.outcome.unreadable === true;

/**
 * Each finished run whose outcome file was unreadable is checked again on every pass (A11-118). A file written after the run ended is read: a
 * corrected one ends the run on its real outcome, so the board moves it off Needs you without a Dismiss. A file that is still wrong changes nothing.
 */
/** Whether a fresh outcome of an unreadable finished run ends it: a valid one other than `working`, which takes no note once a run has ended (A11-118). PURE.
 * @param fresh the outcome the run's file holds now, or null
 */
const doesEndUnreadable = (fresh: WrittenOutcome | null): fresh is WrittenOutcome =>
  fresh !== null && fresh.kind !== "working" && !(fresh.kind === "needs-human" && fresh.unreadable === true);

/**
 * Each parked run's status, from the same listing: one whose agent works again resumes, one that wrote a new outcome has ended again, and one
 * whose workspace is gone is unparked.
 * @param context the pool
 * @param listing the status listing of this pass or look
 * @param listing.status each running run's status, by its label
 * @param listing.quick whether a quick look took it
 */
export function watchParked(context: PoolContext, { status, quick }: Listed): void {
  const watched = new Set<string>();
  const parkedEntries = context.store.get().entries.filter(isParked);
  for (const entry of parkedEntries) {
    watchOneParked({ context, entry, status, watched, quick });
  }
}



function watchOneParked({ context, entry, status, watched, quick }: WatchOneParkedPr): void {
  const { name } = runPlace(context, entry);
  if (watched.has(name)) return;
  watched.add(name);
  const seen = status.get(name);
  if (seen === undefined) {
    unparkMissedRun(context, entry, { name, quick });
    return;
  }
  context.misses.delete(name);
  reviveParkedRun(context, entry, seen);
}

function unparkMissedRun(context: PoolContext, entry: Entry, { name, quick }: UnparkedRunInput): void {
  if (!(quick ? missedByLook : missedAgain)(context, name)) return;
  context.misses.delete(name);
  closeLeftWorkspace(context, entry);
  updateEach(context, runMembers(context, entry), unpark);
}

function reviveParkedRun(context: PoolContext, entry: Entry, seen: string): void {
  const fresh = newOutcome(context, entry);
  if (seen === "working") {
    if (fresh === null) resume(context, entry);
    else markLive(context, entry);
  }
  else if (fresh !== null && isStoppedWorking(seen)) {
    markLive(context, entry);
    settle(context, context.store.get().entries.find((each) => each.ticket.key === entry.ticket.key) ?? entry, fresh);
  }
}

/**
 * Close the workspace of a parked run herdr no longer lists an agent for, by its id, as it is unparked (A11-154): left open, it would keep the run's herdr name and Claude session,
 * and the round that starts next would open beside it. A workspace that is gone already is no refusal worth saying; any other is logged, and the run is unparked as it was.
 * @param context the pool
 * @param entry the parked run
 */
function closeLeftWorkspace(context: PoolContext, entry: Entry): void {
  const { workspace } = entry;
  if (workspace === undefined) return;
  closeWorkspaceLater(context, workspace, (error) => {
    if (!herdrRefusal(error).includes("workspace_not_found")) log(`${entry.ticket.key}: its workspace ${workspace} could not be closed as the run was unparked (${herdrRefusal(error)})`);
  });
}

/** Mark a parked run live again with a fresh stop count. An outcome file written since it parked stays: it is the run's new outcome.
 * @param context the pool
 * @param entry the parked run
 */
function markLive(context: PoolContext, entry: Entry): void {
  rmSync(join(runPlace(context, entry).dir, STOP_COUNT_FILE), { force: true });
  const now = context.now();
  updateEach(context, runMembers(context, entry), (queue, key) => markResumed(queue, key, now));
}

/**
 * A person answered a parked run: its outcome is marked stale, so the stop hook asks for a new one, and the run is live again. The mark is when the run
 * parked. A file the worker wrote after that is its new outcome, and the hook judges it as written; the file it parked on stays where it is (A11-152).
 * @param context the pool
 * @param entry the parked run
 */
function resume(context: PoolContext, entry: Entry): void {
  const { dir } = runPlace(context, entry);
  markOutcomeStale(dir, entry.finishedAt ?? context.now());
  markLive(context, entry);
}

/**
 * The outcome a parked run's worker wrote after the run parked, or null. A file written before then, or one that says what the run parked on,
 * is the old outcome: the run parked on it. The board's `refused` mark on a kind it refused is never stored, so it is set aside for the comparison too (A11-489).
 * A proposed edit is stored with the ticket's text the board read, which the file never holds, so that text is set aside for the comparison.
 * @param context the pool
 * @param entry the run as the queue holds it
 */
function newOutcome(context: PoolContext, entry: Entry): WrittenOutcome | null {
  const path = join(runPlace(context, entry).dir, OUTCOME_FILE);
  if (!existsSync(path) || statSync(path).mtimeMs <= (entry.finishedAt ?? 0)) return null;
  const outcome = parseOutcome(readFileSync(path, "utf8"), { talk: entry.talk === true });
  const edit = proposedEdit(entry);
  const stored = edit === undefined ? entry.outcome : { ...entry.outcome, edit: { ...edit, base: undefined } };
  return JSON.stringify({ ...outcome, refused: undefined }) === JSON.stringify(stored) ? null : outcome;
}

export function rereadUnreadable(context: PoolContext): void {
  const watched = new Set<string>();
  const unreadableEntries = context.store.get().entries.filter(isUnreadable);
  for (const entry of unreadableEntries) {
    if (isFirstWatchOf(watched, runPlace(context, entry).name)) rereadUnreadableRun(context, entry);
  }
}

function rereadUnreadableRun(context: PoolContext, entry: Entry): void {
  const fresh = newOutcome(context, entry);
  if (!doesEndUnreadable(fresh)) return;
  settle(context, context.store.get().entries.find((each) => each.ticket.key === entry.ticket.key) ?? entry, fresh);
}

function isFirstWatchOf(watched: Set<string>, name: string): boolean {
  if (watched.has(name)) return false;
  watched.add(name);
  return true;
}
