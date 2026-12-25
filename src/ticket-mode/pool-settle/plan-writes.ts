// @ts-check

/** What an attached plan writes: the Before-merge lines it moves to After merge in the ticket, the stamp it is written with, and its attach to the tracker. */
import { boardRecordsOf, isSameApartFromRecords } from "../decisions/board-records.ts";
import { type Entry, type Queue } from "../queue/queue-entries-and-outcomes.ts";
import { type PlannedAgainst, recordStampedPlan } from "../queue/queue-ticket-text.ts";
import { forgetRun, log, messageOf, runPlace, update } from "../pool/pool-state.ts";
import { isTransient } from "../outside-calls/attach-retry.ts";
import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { type PlanStamp, stampedPlan, urlsNamedIn } from "../plan-claims/plan-stamp.ts";
import { ticketReadOf, type TicketRead } from "../ticket-source/ticket-read.ts";
import { type Move, withMoves } from "../pool-ticket-text/after-merge-move.ts";
import { dateOf } from "../pool/pool-answer.ts";
import { recordAnswer } from "../queue/queue-answer.ts";
import { blockersOfPlan, writePlanBlockers } from "../pool-ticket-text/pool-plan-blockers.ts";
import { recordPlanBlockers } from "../queue/queue-plan-blockers.ts";
import { planDone } from "../queue/queue-transitions.ts";
import { PLAN_FILE_BYTES } from "./pool-outcome.ts";
import { type Ticket } from "../ticket-source/source.ts";
import { closeWorkspaceLater } from "../pool/pool-close.ts";
import { type RoundEnd } from "../outcomes/round-end.ts";
import { type PoolContext } from "../pool/pool-context.ts";
import { reportedUnread, appendOutcomes } from "./round-records.ts";

/** What a plan moves to After merge: ticket `key`, the moves its plan names, and the text the planner read (`briefed`), when the run recorded one. */
type Moving = Readonly<{ key: string; moves: readonly Move[]; briefed: TicketRead | undefined }>;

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

/** What {@link attachTaken} asks of its caller: whether the run is still the one whose plan is attached, and the record of the round that ends with it. */
type Taking = Readonly<{ current: () => boolean; ends: () => Map<string, RoundEnd> }>;

/**
 * Attach the plan `found` the board takes for the single-ticket planning run `entry`, close its workspace, and queue the ticket again to be worked: the Before-merge lines it moves are written into the ticket first, and the
 * tickets its work waits on are the tracker's blockers before the ticket is queued again, so no run of it starts before they are there to be read (A11-272). Nothing more is done once `current` says the run is no longer
 * the one whose plan this is. A plan that moves nothing awaits nothing before its attach, so the slot it frees is filled in this same pass.
 * The ticket is queued again after this pass has decided, so a pass is asked for and the run starts at once, not at the next interval.
 * @param ctx the pool the run is on
 * @param entry the planning run whose plan is attached
 * @param options the plan the board takes and what the caller asks of the attach
 * @param options.found the plan the board takes
 * @param options.found.files the plan's files in its folder
 * @param options.found.moves the Before-merge lines the plan moves to After merge
 * @param options.taking what the caller asks of the attach
 * @param options.taking.current whether the run is still the one whose plan this is
 * @param options.taking.ends the record of the round that ends with the attach
 */
export async function attachTaken(ctx: PoolContext, entry: Entry, options: Readonly<{ found: Readonly<{ files: string[]; moves: Move[] }>; taking: Taking }>): Promise<void> {
  const { found, taking: { current, ends: endsOf } } = options;
  if (!current()) return;
  const moving = { key: entry.ticket.key, moves: found.moves, briefed: entry.briefedAgainst };
  const stamped = found.moves.length === 0 ? moving.briefed : await writeMoves(ctx, moving);
  const stamp = await attachFilesTo(ctx, { moving, files: found.files, stamped });
  if (!current()) return;
  const named = blockersOfPlan(found.files, moving.key);
  const blockers = named.length === 0 ? named : await writePlanBlockers(ctx, moving.key, named);
  if (!current()) return;
  finishAttached(ctx, entry, { moving, stamped, stamp, blockers, ends: endsOf() });
}

function finishAttached(ctx: PoolContext, entry: Entry, { moving, stamped, stamp, blockers, ends }: Readonly<{ moving: Moving; stamped: TicketRead | undefined; stamp: PlannedAgainst | null; blockers: readonly string[]; ends: ReadonlyMap<string, RoundEnd> }>): void {
  const { key } = moving;
  if (entry.workspace) closeWorkspaceLater(ctx, entry.workspace);
  forgetRun(ctx, runPlace(ctx, entry).name);
  update(ctx, (queue) => recordPlanBlockers(planDone(reportedUnread(recordedOf(moving, stamped, stamp)?.(queue) ?? queue, { ends, key, at: ctx.now() }), key, { now: ctx.now() }), key, blockers));
  appendOutcomes(ctx, ends);
  ctx.wake.run();
}

async function attachFilesTo(ctx: PoolContext, { moving, files, stamped }: Readonly<{ moving: Moving; files: readonly string[]; stamped: TicketRead | undefined }>): Promise<PlannedAgainst | null> {
  const stamp = stampPlan(ctx, files, stamped);
  const note = await ctx.source.attachPlan!(moving.key, files, ctx.settings.planner?.state ?? null);
  if (note !== null) log(note);
  return stamp;
}

/**
 * What the queue records of an attached plan: its stamp, and the run's copy of the ticket moved on to the board's rewrite (`stamped`), or null when there is neither. PURE.
 * @param moving what the plan moves: its key, its moves and the text it was briefed with
 * @param stamped the text the board rewrote the ticket to, when it did
 * @param stamp the stamp the plan was written with, or null
 */
function recordedOf(moving: Moving, stamped: TicketRead | undefined, stamp: PlannedAgainst | null): ((queue: Queue) => Queue) | null {
  if (stamp === null && stamped === moving.briefed) return null;
  return (queue) => {
    const moved = movedOn(queue, moving, stamped);
    return stamp === null ? moved : recordStampedPlan(moved, moving.key, stamp);
  };
}

/**
 * Write the Before-merge lines a plan moves to After merge into ticket `key` (A11-275), read fresh, before the plan is stamped and attached, so a worker is never briefed with a line no branch can meet. Returns the read the plan
 * is stamped with: the rewritten text when the ticket held what the planner read (`briefed`), so the plan is not read as stale for the board's own write (A11-167), and else `briefed` as it was, so a person's edit meanwhile
 * still marks it stale. The Decisions entry is dated by the planner's read, so a retried attach rewrites the ticket to the same text and writes nothing twice. A tracker that cannot edit a ticket's text, a ticket it no longer has
 * and a write it refuses leave the ticket as it is, logged, and the plan is attached all the same: the reviewer's rule still keeps such a line from blocking. A network or server failure is thrown on, for the attach to be tried again.
 * @param ctx the pool the run is on
 * @param moving what the plan moves
 * @param moving.key the ticket's key
 * @param moving.moves the Before-merge lines the plan moves to After merge
 * @param moving.briefed the text the planner read, when it was recorded
 */
async function writeMoves(ctx: PoolContext, { key, moves, briefed }: Moving): Promise<TicketRead | undefined> {
  const { now, source } = ctx;
  if (moves.length === 0) return briefed;
  if (source.updateTicketText === undefined) return unwrittenMove(key, briefed, "this tracker cannot edit a ticket's text");
  const date = dateOf(briefed?.readAt ?? now());
  const written = await writeMovesTo(ctx, { key, moves, date });
  if ("why" in written) return unwrittenMove(key, briefed, written.why);
  const { fresh, rewritten } = written;
  const planned = briefed === undefined ? null : withMoves(briefed.description, moves, date);
  return planned !== null && isSameApartFromRecords(planned, rewritten, boardRecordsOf(ctx.store.get(), key)) ? ticketReadOf({ description: rewritten, updatedAt: fresh.updatedAt }, now()) : briefed;
}

function unwrittenMove(key: string, briefed: TicketRead | undefined, why: string): TicketRead | undefined {
  log(`${key}: ${why}, so the lines its plan moves to After merge stay under Before merge in the ticket`);
  return briefed;
}

type TicketWrite = Readonly<{ fresh: Ticket; rewritten: string }> | Readonly<{ why: string }>;

async function writeMovesTo(ctx: PoolContext, { key, moves, date }: Readonly<{ key: string; moves: readonly Move[]; date: string }>): Promise<TicketWrite> {
  try {
    const written = await writeTicketMoves(ctx, { key, moves, date });
    return written;
  } catch (err) {
    if (isTransient(err)) throw err;
    return { why: `the tracker refused to read or write the ticket (${messageOf(err)})` };
  }
}

async function writeTicketMoves(ctx: PoolContext, { key, moves, date }: Readonly<{ key: string; moves: readonly Move[]; date: string }>): Promise<TicketWrite> {
  const { source } = ctx;
  const fresh = await source.read(key);
  if (fresh === null) return { why: `the tracker has no ticket ${key}` };
  const rewritten = withMoves(fresh.description, moves, date);
  if (rewritten !== fresh.description) await source.updateTicketText!(key, { description: rewritten });
  return { fresh, rewritten };
}

/**
 * Stamp the plan a planning run wrote with the text of the ticket it was briefed with (A11-167, ADR 0005): the file that matches the host file's `tickets.plan` gets a `## Planned against` section before its
 * `## Paths`. The board writes it, so the hash is the planning run's own read and not an agent's copy. Returns the stamp, for the run to keep. A run with no recorded read (one started before this) or a
 * machine with no plan pattern stamps nothing, and such a plan is never read as stale.
 * A plan the stamp would push past the size every reader skips stays unstamped: it is never read as stale, rather than unreadable for its paths.
 * @param ctx the pool the run is on
 * @param files the plan's files as the planner left them
 * @param read the ticket's read the run was briefed with, when it has one
 */
function stampPlan(ctx: PoolContext, files: readonly string[], read: TicketRead | undefined): PlannedAgainst | null {
  const { settings } = ctx;
  if (settings.plan === null || read === undefined) return null;
  const pattern = new RegExp(settings.plan);
  const plan = files.find((file) => pattern.test(basename(file)));
  if (plan === undefined) return null;
  const stamp: PlanStamp = { updatedAt: read.updatedAt, hash: read.hash, files: files.map((file) => basename(file)), description: read.description };
  const text = stampedPlan(readFileSync(plan, "utf8"), stamp);
  if (Buffer.byteLength(text) > PLAN_FILE_BYTES) return null;
  writeFileSync(plan, text);
  return { ...stamp, named: urlsNamedIn(text) };
}

/**
 * Write the lines the plan moves into its ticket ({@link writeMoves}), stamp the plan with the text the ticket then holds, and attach `files` to the ticket, on a tracker that takes plans. Returns what the queue records of it: the
 * stamp, and the run's copy of the ticket moved on to the board's rewrite, or null when there is neither. Throws what the tracker throws, for the caller to retry or hand back.
 * @param ctx the pool the run is on
 * @param files the plan's files
 * @param moving what the plan moves: its key, its moves and the text it was briefed with
 */
export async function attachMoved(ctx: PoolContext, files: readonly string[], moving: Moving): Promise<((queue: Queue) => Queue) | null> {
  const stamped = await writeMoves(ctx, moving);
  const stamp = await attachFilesTo(ctx, { moving, files, stamped });
  return recordedOf(moving, stamped, stamp);
}
