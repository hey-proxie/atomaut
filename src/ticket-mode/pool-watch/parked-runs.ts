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
import { type Entry, proposedEdit, type WrittenOutcome } from "../queue/queue-entries-and-outcomes.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { type Listed, stoppedWorking } from "./run-state.ts";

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
const endsUnreadable = (fresh: WrittenOutcome | null): fresh is WrittenOutcome =>
  fresh !== null && fresh.kind !== "working" && !(fresh.kind === "needs-human" && fresh.unreadable === true);

/**
 * Each parked run's status, from the same listing: one whose agent works again resumes, one that wrote a new outcome has ended again, and one
 * whose workspace is gone is unparked.
 * @param ctx the pool
 * @param listing the status listing of this pass or look
 * @param listing.status each running run's status, by its label
 * @param listing.quick whether a quick look took it
 */
export function watchParked(ctx: PoolContext, { status, quick }: Listed): void {
  const watched = new Set<string>();
  for (const entry of ctx.store.get().entries.filter(isParked)) {
    watchOneParked({ ctx, entry, status, watched, quick });
  }
}

type WatchOneParkedPr = Readonly<{ ctx: PoolContext; entry: Entry; status: ReadonlyMap<string, string>; watched: Set<string>; quick: boolean; }>;

function watchOneParked({ ctx, entry, status, watched, quick }: WatchOneParkedPr): void {
  const { name } = runPlace(ctx, entry);
  if (watched.has(name)) return;
  watched.add(name);
  const seen = status.get(name);
  if (seen === undefined) {
    unparkMissedRun(ctx, entry, { name, quick });
    return;
  }
  ctx.misses.delete(name);
  reviveParkedRun(ctx, entry, seen);
}

function unparkMissedRun(ctx: PoolContext, entry: Entry, { name, quick }: Readonly<{ name: string; quick: boolean }>): void {
  if (!(quick ? missedByLook : missedAgain)(ctx, name)) return;
  ctx.misses.delete(name);
  closeLeftWorkspace(ctx, entry);
  updateEach(ctx, runMembers(ctx, entry), unpark);
}

function reviveParkedRun(ctx: PoolContext, entry: Entry, seen: string): void {
  const fresh = newOutcome(ctx, entry);
  if (seen === "working") {
    if (fresh === null) resume(ctx, entry);
    else markLive(ctx, entry);
  }
  else if (fresh !== null && stoppedWorking(seen)) {
    markLive(ctx, entry);
    settle(ctx, ctx.store.get().entries.find((e) => e.ticket.key === entry.ticket.key) ?? entry, fresh);
  }
}

/**
 * Close the workspace of a parked run herdr no longer lists an agent for, by its id, as it is unparked (A11-154): left open, it would keep the run's herdr name and Claude session,
 * and the round that starts next would open beside it. A workspace that is gone already is no refusal worth saying; any other is logged, and the run is unparked as it was.
 * @param ctx the pool
 * @param entry the parked run
 */
function closeLeftWorkspace(ctx: PoolContext, entry: Entry): void {
  const { workspace } = entry;
  if (workspace === undefined) return;
  closeWorkspaceLater(ctx, workspace, (err) => {
    if (!herdrRefusal(err).includes("workspace_not_found")) log(`${entry.ticket.key}: its workspace ${workspace} could not be closed as the run was unparked (${herdrRefusal(err)})`);
  });
}

/** Mark a parked run live again with a fresh stop count. An outcome file written since it parked stays: it is the run's new outcome.
 * @param ctx the pool
 * @param entry the parked run
 */
function markLive(ctx: PoolContext, entry: Entry): void {
  rmSync(join(runPlace(ctx, entry).dir, STOP_COUNT_FILE), { force: true });
  updateEach(ctx, runMembers(ctx, entry), markResumed);
}

/**
 * A person answered a parked run: its outcome is marked stale, so the stop hook asks for a new one, and the run is live again. The mark is when the run
 * parked. A file the worker wrote after that is its new outcome, and the hook judges it as written; the file it parked on stays where it is (A11-152).
 * @param ctx the pool
 * @param entry the parked run
 */
function resume(ctx: PoolContext, entry: Entry): void {
  const { dir } = runPlace(ctx, entry);
  markOutcomeStale(dir, entry.finishedAt ?? ctx.now());
  markLive(ctx, entry);
}

/**
 * The outcome a parked run's worker wrote after the run parked, or null. A file written before then, or one that says what the run parked on,
 * is the old outcome: the run parked on it. The board's `refused` mark on a kind it refused is never stored, so it is set aside for the comparison too (A11-489).
 * A proposed edit is stored with the ticket's text the board read, which the file never holds, so that text is set aside for the comparison.
 * @param ctx the pool
 * @param entry the run as the queue holds it
 */
function newOutcome(ctx: PoolContext, entry: Entry): WrittenOutcome | null {
  const path = join(runPlace(ctx, entry).dir, OUTCOME_FILE);
  if (!existsSync(path) || statSync(path).mtimeMs <= (entry.finishedAt ?? 0)) return null;
  const outcome = parseOutcome(readFileSync(path, "utf8"), { talk: entry.talk === true });
  const edit = proposedEdit(entry);
  const stored = edit === undefined ? entry.outcome : { ...entry.outcome, edit: { ...edit, base: undefined } };
  return JSON.stringify({ ...outcome, refused: undefined }) === JSON.stringify(stored) ? null : outcome;
}

export function rereadUnreadable(ctx: PoolContext): void {
  const watched = new Set<string>();
  for (const entry of ctx.store.get().entries.filter(isUnreadable)) {
    if (firstWatchOf(watched, runPlace(ctx, entry).name)) rereadUnreadableRun(ctx, entry);
  }
}

function rereadUnreadableRun(ctx: PoolContext, entry: Entry): void {
  const fresh = newOutcome(ctx, entry);
  if (!endsUnreadable(fresh)) return;
  settle(ctx, ctx.store.get().entries.find((e) => e.ticket.key === entry.ticket.key) ?? entry, fresh);
}

function firstWatchOf(watched: Set<string>, name: string): boolean {
  if (watched.has(name)) return false;
  watched.add(name);
  return true;
}
