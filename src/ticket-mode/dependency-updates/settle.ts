// @ts-check
import { STOPPED_ON_THE_BOARD, writerOf } from "../queue-store/queue.ts";
import type { WriterRun } from "../queue/queue-entries-and-outcomes.ts";
import type { Ticket } from "../ticket-source/source.ts";
import { firstLine, releaseOf, sayOnce, type SweepContext } from "./context.ts";
import { reaskOf, type Failed, type Filed, type Requested } from "./filed.ts";

/**
 * Read the state of every request: the ones the writer has finished are filed or failed, and a filed ticket not yet queued is queued.
 * @param ctx the sweep's context
 */
export async function settleRequests(ctx: SweepContext): Promise<void> {
  for (const [key, entry] of Object.entries(ctx.state.tickets)) {
    if (entry.state === "filed" && entry.queue && !entry.queued) await queueFiled(ctx, key, entry);
    if (entry.state === "requested") await settleRun(ctx, key, entry);
  }
}

/**
 * One request whose run may have ended. A re-ask whose run is gone keeps its refusal, so it is asked again with the same words and no third time.
 * A request whose run is not on the board is taken back, since the writer's own search for a duplicate guards against a ticket it made.
 * @param ctx the sweep's context
 * @param key the ticket key the request is for
 * @param entry the request's state
 */
async function settleRun(ctx: SweepContext, key: string, entry: Requested): Promise<void> {
  const run = writerOf(ctx.deps.store.get(), entry.writerRun);
  if (run === undefined && entry.refusal !== undefined) failRunNotOnBoard(ctx, key, entry);
  else if (run === undefined) dropRequestOfMissingRun(ctx, key, entry);
  else if (run.phase === "finished") await settleFinishedRun(ctx, { key, entry, run });
}

function failRunNotOnBoard(ctx: SweepContext, key: string, entry: Requested): void {
  const { deps, state, commit } = ctx;
  state.tickets[key] = failedEntry(ctx, entry, { attempts: entry.attempts, reason: "the run is not on the board" });
  commit();
  deps.log(`dependency updates: the writer run ${entry.writerRun} for ${key} is not on the board, so it is asked again with the refusal later`);
}

function dropRequestOfMissingRun(ctx: SweepContext, key: string, entry: Requested): void {
  const { deps, state, commit } = ctx;
  delete state.tickets[key];
  commit();
  deps.log(`dependency updates: the writer run ${entry.writerRun} for ${key} is not on the board, so the next sweep asks again`);
}

async function settleFinishedRun(ctx: SweepContext, ended: RequestEnd): Promise<void> {
  const { state, commit } = ctx;
  recordEnd(ctx, ended);
  commit();
  const filed = state.tickets[ended.key];
  if (filed?.state === "filed" && filed.queue) await queueFiled(ctx, ended.key, filed);
}

type RequestEnd = Readonly<{ key: string; entry: Requested; run: WriterRun }>;

/**
 * Record how a finished run ended: with no ticket it is failed; with any it is filed, and queued only for exactly one ticket and no failure. Several tickets, or one and a failure, record the refusal, to be asked again with it.
 * A run a person stopped is left unqueued, since asking again would undo the stop.
 * @param ctx the sweep's context
 * @param ended the ticket key the request is for, the request's state and the writer's run that ended
 */
function recordEnd(ctx: SweepContext, ended: RequestEnd): void {
  if (ended.run.tickets.length === 0) {
    failNoTicket(ctx, ended);
    return;
  }
  recordMadeTickets(ctx, ended);
}

function failNoTicket(ctx: SweepContext, ended: RequestEnd): void {
  const { key, entry, run } = ended;
  const { deps, state } = ctx;
  const reason = run.failure ?? "the run made no ticket";
  state.tickets[key] = failedEntry(ctx, entry, { attempts: entry.attempts + 1, reason });
  deps.log(`dependency updates: the writer run ${entry.writerRun} for ${key} made no ticket (${reason})`);
}

function recordMadeTickets(ctx: SweepContext, ended: RequestEnd): void {
  const { key, entry, run } = ended;
  const { state } = ctx;
  const ticket = run.tickets[0]!.key;
  if (run.tickets.length === 1 && run.failure === undefined) {
    state.tickets[key] = { state: "filed", ticket, queue: true, queued: false, ...(entry.reasked === true ? { reasked: true } : {}) };
  } else if (run.failure?.startsWith(STOPPED_ON_THE_BOARD) === true) {
    recordStoppedRun(ctx, ended, ticket);
  } else {
    refuseRun(ctx, ended, ticket);
  }
}

function recordStoppedRun(ctx: SweepContext, ended: RequestEnd, ticket: string): void {
  const { key, entry, run } = ended;
  const { state } = ctx;
  state.tickets[key] = { state: "filed", ticket, queue: false, queued: false, ...(entry.reasked === true ? { reasked: true } : {}) };
  ctx.deps.log(`dependency updates: the writer run ${entry.writerRun} for ${key} was ${run.failure}, so ${ticket} is left unqueued as the person left it`);
}

function refuseRun(ctx: SweepContext, ended: RequestEnd, ticket: string): void {
  const { key, entry, run } = ended;
  const refusal = run.tickets.length > 1
    ? `the writer run made ${run.tickets.length} tickets (${run.tickets.map((made) => made.key).join(", ")}) for one request; the board queues a request's ticket only when the run makes exactly one`
    : `the writer run made ${ticket} and ended with a failure: ${firstLine(run.failure)}`;
  refuse(ctx, { key, ticket, refusal, reasked: entry.reasked === true });
}

/** The entry of a request whose run made no ticket: how it `ended`, when by `deps` and in which release; it keeps the refusal `entry` was asked with. */
function failedEntry({ deps }: SweepContext, entry: Requested, ended: Readonly<{ attempts: number; reason: string }>): Failed {
  const release = releaseOf(deps);
  return { state: "failed", ...ended, at: deps.now(), ...(release === null ? {} : { release }), ...reaskOf(entry) };
}

/**
 * Record that the board cannot queue `ticket`, and why. A first refusal is asked again at the next sweep; a refusal of a re-ask is said once and asked no third time.
 * @param ctx the sweep's context
 * @param refused the request's key, the ticket that cannot be queued, the refusal's words and whether it is a re-ask
 */
function refuse(ctx: SweepContext, refused: Readonly<{ key: string; ticket: string; refusal: string; reasked: boolean }>): void {
  const { key, ticket, refusal, reasked } = refused;
  const filed: Filed = { state: "filed", ticket, queue: false, queued: false, refusal, ...(reasked ? { reasked } : {}) };
  ctx.record(key, filed);
  if (reasked) sayOnce(ctx, `dependency updates: ${key}: the writer was asked again with the refusal and the board still cannot queue ${ticket}: ${refusal}`);
  else ctx.deps.log(`dependency updates: ${ticket} is not queued for ${key} (${refusal}), so the writer is asked again with the refusal`);
}

/**
 * Put the ticket the writer made on the queue, as a person's add would. A ticket the tracker cannot be read for yet is tried again next sweep; one the queue refuses records the refusal, to be asked again with it. An add that threw
 * with the ticket on the queue all the same (its save failed) is queued, not refused: asking again would make a second of a ticket that is being worked.
 * @param ctx the sweep's context
 * @param key the ticket key the request is for
 * @param entry the filed ticket
 */
async function queueFiled(ctx: SweepContext, key: string, entry: Filed): Promise<void> {
  const { commit } = ctx;
  const read = await readFiledTicket(ctx, entry.ticket);
  if (read === undefined) return;
  if (read === null) {
    sayOnce(ctx, `dependency updates: ${entry.ticket} is not in the tracker yet, so the next sweep queues it`);
    return;
  }
  queueFiledTicket(ctx, { key, entry, read });
  commit();
}

async function readFiledTicket(ctx: SweepContext, ticket: string): Promise<Ticket | null | undefined> {
  try {
    return await ctx.deps.source.read(ticket);
  } catch (err) {
    sayOnce(ctx, `dependency updates: ${ticket} could not be read from the tracker (${firstLine(err)}), so the next sweep queues it`);
    return undefined;
  }
}

function queueFiledTicket(ctx: SweepContext, filing: Readonly<{ key: string; entry: Filed; read: Ticket }>): void {
  const { key, entry, read } = filing;
  const { deps } = ctx;
  try {
    deps.queueTickets([read], deps.runChoice(), { plan: false });
    recordQueued(ctx, key, entry);
  } catch (err) {
    recordAddError(ctx, filing, err);
  }
}

function recordAddError(ctx: SweepContext, filing: Readonly<{ key: string; entry: Filed }>, err: unknown): void {
  const { key, entry } = filing;
  const { deps, state } = ctx;
  const { ticket } = entry;
  if (deps.store.get().entries.some((queuedEntry) => queuedEntry.ticket.key === ticket)) {
    state.tickets[key] = { ...entry, queued: true };
    deps.log(`dependency updates: queued ${ticket} for ${key}, though the add said ${firstLine(err)}`);
  } else refuse(ctx, { key, ticket, refusal: `the queue refused ${ticket}: ${firstLine(err)}`, reasked: entry.reasked === true });
}

function recordQueued(ctx: SweepContext, key: string, entry: Filed): void {
  const { state } = ctx;
  state.tickets[key] = { ...entry, queued: true };
  ctx.deps.log(`dependency updates: queued ${entry.ticket} for ${key}`);
}
