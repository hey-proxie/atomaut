// @ts-check

/** What an attached plan writes: the Before-merge lines it moves to After merge in the ticket, the lines it narrows in the ticket's Decisions, the stamp it is written with, and its attach to the tracker. */
import { writeFile } from "node:fs/promises";
import { basename } from "node:path";

import { hasFeatures } from "../../plugins/has-features.ts";
import { boardRecordsOf, isSameApartFromRecords } from "../decisions/board-records.ts";
import { heldNarrowings, withNarrowings } from "../narrowed-lines/narrowing-entry.ts";
import { isTransient } from "../outside-calls/attach-retry.ts";
import { stampedPlan, urlsNamedIn } from "../plan-claims/plan-stamp.ts";
import type { PlanStamp } from "../plan-claims/plan-stamp.types.ts";
import { dateOf } from "../pool/pool-answer.ts";
import { closeWorkspaceLater } from "../pool/pool-close.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { forgetRun, log, messageOf, runPlace, update } from "../pool/pool-state.ts";
import { withMoves } from "../pool-ticket-text/after-merge-move/ticket-rewrite.ts";
import { readCurrentPlan } from "../pool-ticket-text/plan-files.ts";
import { blockersOfPlan, writePlanBlockers } from "../pool-ticket-text/pool-plan-blockers.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { planDone } from "../queue/queue-transitions/plan-done.ts";
import { recordAnswer } from "../queue/ticket-reads/queue-answer.ts";
import { recordStampedPlan } from "../queue/ticket-reads/queue-ticket-text.ts";
import type { PlannedAgainst } from "../queue/ticket-reads/queue-ticket-text.types.ts";
import { recordPlanBlockers } from "../queue/waits/queue-plan-blockers.ts";
import { ticketReadOf } from "../ticket-source/ticket-read.ts";
import type { TicketRead } from "../ticket-source/ticket-read.types.ts";
import type { AttachedRecord, Moving, PlanFilesRequest, PlanTakingContext, PlanWrite, QueueChange, Stamping, TakenPlanOptions, TextEditingContext, TicketWrite } from "./plan-writes.types.ts";
import { PLAN_FILE_BYTES } from "./pool-outcome.ts";
import { appendOutcomes, reportedUnread } from "./round-records.ts";

/**
 * The run's copy of ticket `key` moved on to `stamped`, the text its plan was stamped with, when that is the board's own rewrite and not the text the run was briefed with (`briefed`). What the run was briefed
 * against stays the planner's read: a batch's attach tried again checks each plan against the text its planner read, and the board's own Decisions entry must not make it ask for a `## Ticket decisions` section. PURE.
 * @param queue the queue the change is made on
 * @param moving the ticket's key and the text its run was briefed with
 * @param moving.key the ticket's key
 * @param moving.briefed the text the run was briefed with, when it recorded one
 * @param stamped the text the plan is stamped with, when the board rewrote the ticket
 */
const movedOn = (queue: Queue, { key, briefed }: Pick<Moving, "key" | "briefed">, stamped: TicketRead | undefined): Queue =>
  (stamped === undefined || stamped === briefed ? queue : recordAnswer(queue, key, stamped));

/** Whether the tracker of `context` takes plans, which every attach needs. */
export const canTakePlans = (context: PoolContext): context is PlanTakingContext => hasFeatures(context.source, "attachPlan");

/** Whether the tracker of `context` can edit a ticket's text. */
const canEditText = (context: PoolContext): context is TextEditingContext => hasFeatures(context.source, "updateTicketText");

/**
 * Attach the plan `found` the board takes for the single-ticket planning run `entry`, close its workspace, and queue the ticket again to be worked: the Before-merge lines it moves are written into the ticket first, and the
 * tickets its work waits on are the tracker's blockers before the ticket is queued again, so no run of it starts before they are there to be read (A11-272). Nothing more is done once `current` says the run is no longer
 * the one whose plan this is. A plan that moves and narrows nothing awaits only the read and write of its stamp before its attach, and is not attached for a
 * run that ended during them; a ticket the plan rewrote gets its plan whatever happened meanwhile.
 * The ticket is queued again after this pass has decided, so a pass is asked for and the run starts at once, not at the next interval.
 * @param context the pool the run is on
 * @param entry the planning run whose plan is attached
 * @param options the plan the board takes and what the caller asks of the attach
 * @param options.found the plan the board takes
 * @param options.found.files the plan's files in its folder
 * @param options.found.moves the Before-merge lines the plan moves to After merge
 * @param options.taking what the caller asks of the attach
 * @param options.taking.current whether the run is still the one whose plan this is
 * @param options.taking.ends the record of the round that ends with the attach
 */
export async function attachTaken(context: PlanTakingContext, entry: Entry, options: TakenPlanOptions): Promise<void> {
  const { found, taking: { current, ends: endsOf } } = options;
  if (!current()) return;
  const moving = { key: entry.ticket.key, moves: found.moves, narrowings: found.narrowings, briefed: entry.briefedAgainst };
  const stamped = isWithoutTextChange(moving) ? moving.briefed : await writePlanText(context, moving);
  const stamp = await attachFilesTo(context, { moving, files: found.files, stamped, stillWanted: isWithoutTextChange(moving) ? current : undefined });
  if (!current()) return;
  const named = blockersOfPlan(found.files, moving.key);
  const blockers = named.length === 0 ? named : await writePlanBlockers(context, moving.key, named);
  if (!current()) return;
  finishAttached(context, entry, { moving, stamped, stamp, blockers, ends: endsOf() });
}

function finishAttached(context: PoolContext, entry: Entry, { moving, stamped, stamp, blockers, ends }: AttachedRecord): void {
  const { key } = moving;
  if (entry.workspace) closeWorkspaceLater(context, entry.workspace);
  forgetRun(context, runPlace(context, entry).name);
  update(context, (queue) => {
    const changed = recordedOf(moving, stamped, stamp)?.(queue) ?? queue;
    const planned = planDone(reportedUnread(changed, { ends, key, at: context.now() }), key, { now: context.now() });
    return recordPlanBlockers(planned, key, blockers);
  });
  appendOutcomes(context, ends);
  context.wake.run();
}

async function attachFilesTo(context: PlanTakingContext, { moving, files, stamped, stillWanted }: PlanFilesRequest): Promise<PlannedAgainst | null> {
  const stamp = await stampPlan(context, files, { read: stamped, moving });
  if (stillWanted?.() === false) return null;
  const note = await context.source.attachPlan(moving.key, files, context.settings.planner?.state ?? null);
  if (note !== null) log(note);
  return stamp;
}

/**
 * What the queue records of an attached plan: its stamp, and the run's copy of the ticket moved on to the board's rewrite (`stamped`), or null when there is neither. PURE.
 * @param moving what the plan writes: its key, moves and narrowings, and the text it was briefed with
 * @param stamped the text the board rewrote the ticket to, when it did
 * @param stamp the stamp the plan was written with, or null
 */
function recordedOf(moving: Moving, stamped: TicketRead | undefined, stamp: PlannedAgainst | null): QueueChange | null {
  if (stamp === null && stamped === moving.briefed) return null;
  return (queue) => {
    const moved = movedOn(queue, moving, stamped);
    return stamp === null ? moved : recordStampedPlan(moved, moving.key, stamp);
  };
}

/**
 * Write what a plan writes into its ticket, read fresh, before the plan is stamped and attached: the Before-merge lines it moves to After merge (A11-275), so a worker is never briefed with a line no branch can meet, and the
 * lines it narrows as Decisions (HEY-452), so the reviewer accepts those gaps. Returns the read the plan is stamped with: the rewritten text when the ticket held what the planner read (`briefed`), so the plan is not read as
 * stale for the board's own write (A11-167), and else `briefed` as it was, so a person's edit meanwhile still marks it stale. Decisions entries are dated by the planner's read, so a retried attach writes nothing twice. A
 * tracker that cannot edit a ticket's text, a ticket it no longer has and a write it refuses leave the ticket as it is, logged, and the plan is attached all the same: the reviewer's rule still keeps a moved line from
 * blocking, and refuses a narrowed one. A network or server failure is thrown on, for the attach to be tried again.
 * @param context the pool the run is on
 * @param moving what the plan writes
 * @param moving.key the ticket's key
 * @param moving.moves the Before-merge lines the plan moves to After merge
 * @param moving.narrowings the lines the plan narrows
 * @param moving.briefed the text the planner read, when it was recorded
 */
async function writePlanText(context: PoolContext, moving: Moving): Promise<TicketRead | undefined> {
  const { key, moves, narrowings, briefed } = moving;
  const { now } = context;
  if (isWithoutTextChange(moving)) return briefed;
  if (!canEditText(context)) return leftUnwritten(key, briefed, "this tracker cannot edit a ticket's text");
  const date = dateOf(briefed?.readAt ?? now());
  const written = await tryWritePlanText(context, { key, moves, narrowings, date });
  if ("why" in written) return leftUnwritten(key, briefed, written.why);
  const { fresh, rewritten } = written;
  const planned = briefed === undefined ? null : rewrittenFrom(briefed.description, { key, moves, narrowings, date });
  return planned !== null && isSameApartFromRecords(planned, rewritten, boardRecordsOf(context.store.get(), key)) ? ticketReadOf({ description: rewritten, updatedAt: fresh.updatedAt }, now()) : briefed;
}

function leftUnwritten(key: string, briefed: TicketRead | undefined, why: string): TicketRead | undefined {
  log(`${key}: ${why}, so the ticket does not record the lines its plan moves to After merge or narrows`);
  return briefed;
}

async function tryWritePlanText(context: TextEditingContext, write: PlanWrite): Promise<TicketWrite> {
  try {
    const written = await rewriteTicket(context, write);
    return written;
  } catch (error) {
    if (isTransient(error)) throw error;
    return { why: `the tracker refused to read or write the ticket (${messageOf(error)})` };
  }
}

async function rewriteTicket(context: TextEditingContext, write: PlanWrite): Promise<TicketWrite> {
  const { key, narrowings } = write;
  const { source } = context;
  const fresh = await source.read(key);
  if (fresh === null) return { why: `the tracker has no ticket ${key}` };
  const gone = narrowings.length - heldNarrowings(fresh.description, narrowings).length;
  if (gone > 0) log(`${key}: ${gone} of the lines its plan narrows are no longer in the ticket, so they are not written`);
  const rewritten = rewrittenFrom(fresh.description, write);
  if (rewritten !== fresh.description) await source.updateTicketText(key, { description: rewritten });
  return { fresh, rewritten };
}

/** Whether the plan, with no `moves` and no `narrowings`, leaves the ticket's text as it is. PURE. */
const isWithoutTextChange = ({ moves, narrowings }: Moving): boolean => moves.length === 0 && narrowings.length === 0;

/** `description` with the plan's `moves` made and then its `narrowings` recorded on `date`, those of lines it holds. PURE. */
const rewrittenFrom = (description: string, { moves, narrowings, date }: PlanWrite): string =>
  withNarrowings(withMoves(description, moves, date), heldNarrowings(description, narrowings), date);

/**
 * Stamp the plan a planning run wrote with the text of the ticket it was briefed with (A11-167, ADR 0005): the current plan among the files (`readCurrentPlan`) gets a `## Planned against` section before its
 * `## Paths`. The board writes it, so the hash is the planning run's own read and not an agent's copy. Returns the stamp, for the run to keep. A run with no recorded read (one started before this) or a
 * machine with no plan pattern stamps nothing, and such a plan is never read as stale.
 * A plan the stamp would push past the size every reader skips stays unstamped: it is never read as stale, rather than unreadable for its paths.
 * @param context the pool the run is on
 * @param files the plan's files as the planner left them
 * @param stamping the text the plan is stamped with and the plan's move
 * @param stamping.read the ticket's read the run was briefed with, when it has one
 * @param stamping.moving what the plan moves
 */
async function stampPlan(context: PoolContext, files: readonly string[], { read, moving }: Stamping): Promise<PlannedAgainst | null> {
  const { settings } = context;
  if (read === undefined || settings.plan === null) return null;
  const plan = await readCurrentPlan(files, settings.plan);
  if (plan === null) return null;
  const stamp: PlanStamp = { updatedAt: read.updatedAt, hash: read.hash, files: files.map((file) => basename(file)), description: read.description, ...movedFieldsOf(context, moving, read) };
  const text = stampedPlan(plan.text, stamp);
  if (Buffer.byteLength(text) > PLAN_FILE_BYTES) return null;
  await writeFile(plan.path, text);
  return { ...stamp, named: urlsNamedIn(text) };
}

/**
 * What the stamp says of moved files (HEY-444): when the planner's text (`briefed`, else `read`) was read, and the moves the plan of ticket `key` is told of. A planner's round that amends a plan keeps the ones that plan was told of.
 * @param context the pool the run is on
 */
export function movedFieldsOf(context: PoolContext, { key, briefed }: Moving, read: TicketRead): Pick<PlanStamp, "ticketRead" | "told"> {
  const entry = context.store.get().entries.find((each) => each.ticket.key === key);
  const told = entry?.movedTold ?? entry?.plannedAgainst?.told;
  return { ticketRead: new Date((briefed ?? read).readAt).toISOString(), ...(told !== undefined && { told }) };
}

/**
 * Write the lines the plan moves or narrows into its ticket ({@link writePlanText}), stamp the plan with the text the ticket then holds, and attach `files` to the ticket, on a tracker that takes plans. Returns what the queue records of it: the
 * stamp, and the run's copy of the ticket moved on to the board's rewrite, or null when there is neither. Throws what the tracker throws, for the caller to retry or hand back.
 * @param context the pool the run is on
 * @param files the plan's files
 * @param moving what the plan writes: its key, moves and narrowings, and the text it was briefed with
 */
export async function attachMoved(context: PlanTakingContext, files: readonly string[], moving: Moving): Promise<QueueChange | null> {
  const stamped = await writePlanText(context, moving);
  const stamp = await attachFilesTo(context, { moving, files, stamped });
  return recordedOf(moving, stamped, stamp);
}
