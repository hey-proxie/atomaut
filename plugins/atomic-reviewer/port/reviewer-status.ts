/**
 * How the port reads a seat's reviewer from herdr: whether it is live, whether its turn has ended (confirmed over time), whether its pane shows progress, and whether it is working.
 */
import { createHash } from "node:crypto";

import type { ListedAgent } from "../../../src/agents/herdr-agents.ts";
import type { Unreadable } from "../../../src/lib/unreadable.types.ts";
import type { ReviewerProgress, ReviewerRef, ReviewerSettled } from "../../../src/plugins/contracts/reviewer.types.ts";
import type { SeatLabelHead } from "../index.types.ts";
import { paneProgress, showsWorkingRow } from "../progress.ts";
import { holdSpentEngine, seatEngineOf } from "./engines.ts";
import { listedOf, readPane } from "./herdr-reads.ts";
import { boardOf, nowOf } from "./port-context.ts";
import type { Context, SeatPane } from "./port-context.types.ts";
import { seatOf } from "./seats.ts";

/**
 * The statuses herdr shows for a reviewer between turns: idle or done. A pane shows `idle` between the steps of a turn too (a long test command, say), so neither ends a reviewer on one read: only once it has held for
 * {@link REVIEWER_ENDED_CONFIRM_MS} (A11-519). `unknown`, no agent detected in its pane, is not here: it is not known to be anything (`spareDecision`'s rule), so it is `working` for as long as it lasts, and only a pane herdr has
 * shown gone (`paneless`, which the listing marks) ends it, at once.
 */
const BETWEEN_TURNS_STATUSES: ReadonlySet<string> = new Set(["idle", "done"]);

/**
 * How long a reviewer must be read idle or done, with no other read between, before its turn is taken as over (A11-519): longer than a pause between the steps of a turn, and well inside the pool's fifteen-minute
 * retry (A11-485), so a reviewer that really ended still gets its prompt and its fresh start within a sweep or two.
 */
export const REVIEWER_ENDED_CONFIRM_MS = 3 * 60_000;

/** How long a pane herdr reads idle or done must show the same text before its working row is taken as history (HEY-550): a running turn changes it every second, by its timer or spinner. */
export const FROZEN_ROW_MS = 12_000;

/** The status herdr shows for a reviewer waiting on a dialog (A11-221). */
export const BLOCKED_STATUS = "blocked";

export async function isLiveReviewer(context: Context, { pr, head }: ReviewerRef): Promise<boolean> {
  const seat = seatOf(context, pr);
  if ("refusal" in seat || boardOf(context).heads.get(seat.label) !== head) return false;
  const agents = await listedOf(context);
  return agents?.some((agent) => agent.label === seat.label) ?? false;
}

/**
 * Whether the reviewer of the pull request `pr` at `head` has ended, read through `context`. herdr's listing is read for it, and a listing herdr did not read says nothing of it: the reviewer is `working`
 * as far as anyone can tell, and nothing is said of it on a guess.
 */
export async function settledReviewer(context: Context, { pr, head }: ReviewerRef): Promise<ReviewerSettled> {
  const seat = seatOf(context, pr);
  if ("refusal" in seat || boardOf(context).heads.get(seat.label) !== head) return "gone";
  const agents = await listedOf(context);
  if (agents === null) return "working";
  const holders = agents.filter((agent) => agent.label === seat.label);
  if (holders.length === 0) return "gone";
  return endedOrWorking(context, `${seat.label}@${head}`, holders);
}

/**
 * Whether `holders`, the seat's listed agents, have ENDED, which is that they have really exited (A11-519): each is `paneless` (herdr has shown its pane gone) or between turns, and, unless all are paneless, the seat has been
 * read between turns, with no other read between, for {@link REVIEWER_ENDED_CONFIRM_MS}. Any other read (`working`, or `unknown` without `paneless`) is `working`, and clears the time `context` keeps under `key` (`label@head`).
 */
function endedOrWorking(context: Context, key: string, holders: readonly ListedAgent[]): ReviewerSettled {
  if (holders.some((agent) => !(agent.paneless === true || BETWEEN_TURNS_STATUSES.has(agent.status)))) {
    context.idleSince.delete(key);
    return "working";
  }
  return holders.every((agent) => agent.paneless === true) || isBetweenTurnsForLong(context, key) ? "ended" : "working";
}

/** Whether the seat under `key` has been read between turns for {@link REVIEWER_ENDED_CONFIRM_MS}, counting from the first such read `context` keeps, which this read starts when there is none. */
function isBetweenTurnsForLong(context: Context, key: string): boolean {
  const now = nowOf(context);
  const since = context.idleSince.get(key) ?? now;
  context.idleSince.set(key, since);
  return now - since >= REVIEWER_ENDED_CONFIRM_MS;
}

/** Forgets when the seat `label`'s reviewer was first read between turns, and what its pane then showed, for every head, in `context`: a prompt sent or a start made begins a new turn (A11-519). */
export function forgetIdle(context: Context, label: string): void {
  for (const kept of [context.idleSince, context.frozenRows]) forgetSeat(kept, label);
}

/** Drops from `kept` every head of the seat `label`. */
function forgetSeat(kept: Map<string, unknown>, label: string): void {
  for (const key of kept.keys()) if (key.startsWith(`${label}@`)) kept.delete(key);
}

/**
 * What the pane of the reviewer for `pr` at `head` shows of its progress (HEY-260), read through `context`, or null when there is none to judge: no reviewer for the head, one whose pane is gone, one a call of the port holds, or one that is blocked, which is `unblock`'s.
 */
export async function progressOfReviewer(context: Context, { pr, head }: ReviewerRef): Promise<ReviewerProgress | null> {
  const seat = seatOf(context, pr);
  if ("refusal" in seat || boardOf(context).heads.get(seat.label) !== head || context.holding.has(seat.label)) return null;
  const agents = await listedOf(context);
  if (agents === null) return { unread: `herdr did not list the ${boardOf(context).session} session` };
  const holders = agents.filter((agent) => agent.label === seat.label);
  return isJudged(holders) ? readProgress(context, { label: seat.label, head }, holders) : null;
}

/** Whether a seat's `holders` include a reviewer whose pane says something of its progress: not none, not gone, and not blocked. */
const isJudged = (holders: readonly ListedAgent[]): boolean => holders.some((agent) => agent.paneless !== true) && holders.every((agent) => agent.status !== BLOCKED_STATUS);

/**
 * The progress the pane of the seat `label` at `head` shows through `context`, marked idle when all its `holders` are between turns and the pane shows no working row (HEY-443), or a frozen one (HEY-550). A usage limit holds its engine, and is marked `limited` only where the port
 * has a second engine to start the review again on (HEY-397): without one the reviewer is continued and replaced as any stalled one is.
 */
async function readProgress(context: Context, { label, head }: SeatLabelHead, holders: readonly ListedAgent[]): Promise<ReviewerProgress> {
  const pane = await readPane(boardOf(context), label);
  if (typeof pane !== "string") return pane;
  const isIdle = isAtRest(context, { key: `${label}@${head}`, pane }, holders);
  const engine = seatEngineOf(context, label, head)?.engine ?? "codex";
  const { limited, ...seen } = paneProgress(pane, engine);
  const restartable = limited === true && await holdSpentEngine(context, engine, { label, head });
  return { ...seen, ...(restartable && { limited: true as const }), ...(isIdle && { idle: true as const }) };
}

/**
 * Whether the reviewer under `key` is between turns by both what herdr says of its `holders` and what its `pane` shows: no working row, or one on a pane whose whole text has not changed for {@link FROZEN_ROW_MS}, which is what
 * a restored pane shows. A changed text, or a status that is not between turns, starts that time again, as `context` keeps it.
 */
function isAtRest(context: Context, { key, pane }: SeatPane, holders: readonly ListedAgent[]): boolean {
  const isBetweenTurns = holders.every((agent) => BETWEEN_TURNS_STATUSES.has(agent.status));
  if (isBetweenTurns && showsWorkingRow(pane)) return isUnchangedForLong(context, key, pane);
  context.frozenRows.delete(key);
  return isBetweenTurns;
}

/** Whether the pane under `key` has shown the text `pane` for {@link FROZEN_ROW_MS}, counting from the first read of it `context` keeps, which this read starts when the text is new. */
function isUnchangedForLong(context: Context, key: string, pane: string): boolean {
  const [now, digest] = [nowOf(context), createHash("sha256").update(pane).digest("hex")];
  const known = context.frozenRows.get(key);
  const since = known?.digest === digest ? known.since : now;
  context.frozenRows.set(key, { digest, since });
  return now - since >= FROZEN_ROW_MS;
}

/** Whether herdr, asked through `context`, says the seat `label` is working, or that herdr lists nothing it can read. */
export async function seatWork(context: Context, label: string): Promise<boolean | Unreadable> {
  const agents = await listedOf(context);
  if (agents === null) return { unreadable: `herdr did not list the ${boardOf(context).session} session` };
  return agents.some((agent) => agent.label === label && agent.status === "working");
}
