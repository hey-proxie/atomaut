// @ts-check
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { STOPPED_ON_THE_BOARD, writerOf } from "../queue-store/queue.ts";
import type { NothingToFile } from "../run-filing/nothing-to-file.types.ts";
import { firstLine, releaseOf, sayOnce } from "./context.ts";
import type { SweepContext } from "./context.types.ts";
import { reaskOf } from "./filed.ts";
import type { Failed, Filed, Requested } from "./filed.types.ts";
import type { FailedAttempt, FiledRead, KeyedFiled, RefusedTicket, RequestEnd } from "./settle.types.ts";

/**
 * Read the state of every request: the ones the writer has finished are filed or failed, and a filed ticket not yet queued is queued.
 * @param context the sweep's context
 */
export async function settleRequests(context: SweepContext): Promise<void> {
  for (const [key, entry] of Object.entries(context.state.tickets)) {
    if (entry.state === "filed" && entry.queue && !entry.queued) await queueFiled(context, key, entry);
    if (entry.state === "requested") await settleRun(context, key, entry);
  }
}

/**
 * One request whose run may have ended. A re-ask whose run is gone keeps its refusal, so it is asked again with the same words and no third time.
 * A request whose run is not on the board is taken back, since the writer's own search for a duplicate guards against a ticket it made.
 * @param context the sweep's context
 * @param key the ticket key the request is for
 * @param entry the request's state
 */
async function settleRun(context: SweepContext, key: string, entry: Requested): Promise<void> {
  const run = writerOf(context.deps.store.get(), entry.writerRun);
  if (run === undefined && entry.refusal !== undefined) failRunNotOnBoard(context, key, entry);
  else if (run === undefined) await settleMissingRun(context, key, entry);
  else if (run.phase === "finished") await settleFinishedRun(context, { key, entry, run });
}

/**
 * A request whose run is not on the board: recorded as found nothing to file when its folder says so (HEY-555), else taken back.
 * @param context the sweep's context
 * @param key the ticket key the request is for
 * @param entry the request's state
 */
async function settleMissingRun(context: SweepContext, key: string, entry: Requested): Promise<void> {
  const found = (await context.deps.foundNothing?.(entry.writerRun)) ?? null;
  if (found === null) return dropRequestOfMissingRun(context, key, entry);
  recordNothingToFile(context, { key, entry }, found);
  context.commit();
}

function failRunNotOnBoard(context: SweepContext, key: string, entry: Requested): void {
  const { deps, state, commit } = context;
  state.tickets[key] = failedEntry(context, entry, { attempts: entry.attempts, reason: "the run is not on the board" });
  commit();
  deps.log(`dependency updates: the writer run ${entry.writerRun} for ${key} is not on the board, so it is asked again with the refusal later`);
}

function dropRequestOfMissingRun(context: SweepContext, key: string, entry: Requested): void {
  const { deps, state, commit } = context;
  Reflect.deleteProperty(state.tickets, key);
  commit();
  deps.log(`dependency updates: the writer run ${entry.writerRun} for ${key} is not on the board, so the next sweep asks again`);
}

async function settleFinishedRun(context: SweepContext, ended: RequestEnd): Promise<void> {
  const { state, commit } = context;
  recordEnd(context, ended);
  commit();
  const filed = state.tickets[ended.key];
  if (filed?.state === "filed" && filed.queue) await queueFiled(context, ended.key, filed);
}

/**
 * Record how a finished run ended: with no ticket it is failed; with any it is filed, and queued only for exactly one ticket and no failure. Several tickets, or one and a failure, record the refusal, to be asked again with it.
 * A run a person stopped is left unqueued, since asking again would undo the stop.
 * @param context the sweep's context
 * @param ended the ticket key the request is for, the request's state and the writer's run that ended
 */
function recordEnd(context: SweepContext, ended: RequestEnd): void {
  const { nothingToFile } = ended.run;
  if (nothingToFile !== undefined) {
    recordNothingToFile(context, ended, nothingToFile);
    return;
  }
  if (ended.run.tickets.length === 0) {
    failNoTicket(context, ended);
    return;
  }
  recordMadeTickets(context, ended);
}

function failNoTicket(context: SweepContext, ended: RequestEnd): void {
  const { key, entry, run } = ended;
  const { deps, state } = context;
  const reason = run.failure ?? "the run made no ticket";
  state.tickets[key] = failedEntry(context, entry, { attempts: entry.attempts + 1, reason });
  deps.log(`dependency updates: the writer run ${entry.writerRun} for ${key} made no ticket (${reason})`);
}

/**
 * A request that found nothing to file (HEY-555): the existing ticket it named is the entry's, which the board does not queue; with none it is declined, and asked for again a day on at the earliest.
 * @param context the sweep's context
 * @param ended the ticket key the request is for and the request's state
 * @param found why there was nothing to file, and the existing tickets named
 * @param found.reason why
 * @param found.tickets the existing tickets
 */
function recordNothingToFile(context: SweepContext, ended: Pick<RequestEnd, "key" | "entry">, { reason, tickets }: NothingToFile): void {
  const { key, entry } = ended;
  const { deps, state } = context;
  const [ticket] = tickets;
  state.tickets[key] = ticket === undefined
    ? { ...failedEntry(context, entry, { attempts: entry.attempts + 1, reason: `there is nothing to file: ${firstLine(reason)}` }), declined: true }
    : { state: "filed", ticket, queue: false, queued: false };
  deps.log(`dependency updates: the writer run ${entry.writerRun} for ${key} found nothing to file${ticket === undefined ? "" : ` and named ${ticket}`}`);
}

function recordMadeTickets(context: SweepContext, ended: RequestEnd): void {
  const { key, entry, run } = ended;
  const { state } = context;
  const ticket = run.tickets[0].key;
  if (run.tickets.length === 1 && run.failure === undefined) {
    state.tickets[key] = { state: "filed", ticket, queue: true, queued: false, ...(entry.reasked === true && { reasked: true }) };
  } else if (run.failure?.startsWith(STOPPED_ON_THE_BOARD) === true) {
    recordStoppedRun(context, ended, ticket);
  } else {
    refuseRun(context, ended, ticket);
  }
}

function recordStoppedRun(context: SweepContext, ended: RequestEnd, ticket: string): void {
  const { key, entry, run } = ended;
  const { state } = context;
  state.tickets[key] = { state: "filed", ticket, queue: false, queued: false, ...(entry.reasked === true && { reasked: true }) };
  context.deps.log(`dependency updates: the writer run ${entry.writerRun} for ${key} was ${run.failure}, so ${ticket} is left unqueued as the person left it`);
}

function refuseRun(context: SweepContext, ended: RequestEnd, ticket: string): void {
  const { key, entry, run } = ended;
  const refusal = run.tickets.length > 1
    ? `the writer run made ${run.tickets.length} tickets (${run.tickets.map((made) => made.key).join(", ")}) for one request; the board queues a request's ticket only when the run makes exactly one`
    : `the writer run made ${ticket} and ended with a failure: ${firstLine(run.failure)}`;
  refuse(context, { key, ticket, refusal, reasked: entry.reasked === true });
}

/** The entry of a request whose run made no ticket: how it `ended`, when by `deps` and in which release; it keeps the refusal `entry` was asked with. */
function failedEntry({ deps }: SweepContext, entry: Requested, ended: FailedAttempt): Failed {
  const release = releaseOf(deps);
  return { state: "failed", ...ended, at: deps.now(), ...(release !== null && { release }), ...reaskOf(entry) };
}

/**
 * Record that the board cannot queue `ticket`, and why. A first refusal is asked again at the next sweep; a refusal of a re-ask is said once and asked no third time.
 * @param context the sweep's context
 * @param refused the request's key, the ticket that cannot be queued, the refusal's words and whether it is a re-ask
 */
function refuse(context: SweepContext, refused: RefusedTicket): void {
  const { key, ticket, refusal, reasked } = refused;
  const filed: Filed = { state: "filed", ticket, queue: false, queued: false, refusal, ...(reasked && { reasked }) };
  context.record(key, filed);
  if (reasked) sayOnce(context, `dependency updates: ${key}: the writer was asked again with the refusal and the board still cannot queue ${ticket}: ${refusal}`);
  else context.deps.log(`dependency updates: ${ticket} is not queued for ${key} (${refusal}), so the writer is asked again with the refusal`);
}

/**
 * Put the ticket the writer made on the queue, as a person's add would. A ticket the tracker cannot be read for yet is tried again next sweep; one the queue refuses records the refusal, to be asked again with it. An add that threw
 * with the ticket on the queue all the same (its save failed) is queued, not refused: asking again would make a second of a ticket that is being worked.
 * @param context the sweep's context
 * @param key the ticket key the request is for
 * @param entry the filed ticket
 */
async function queueFiled(context: SweepContext, key: string, entry: Filed): Promise<void> {
  const { commit } = context;
  const read = await readFiledTicket(context, entry.ticket);
  if (read === "unreadable") return;
  if (read === "absent") {
    sayOnce(context, `dependency updates: ${entry.ticket} is not in the tracker yet, so the next sweep queues it`);
    return;
  }
  queueFiledTicket(context, { key, entry, read });
  commit();
}

async function readFiledTicket(context: SweepContext, ticket: string): Promise<Ticket | "absent" | "unreadable"> {
  const key = `dependency-filed ${ticket}`;
  try {
    return await answeredTicket(context, ticket, key);
  } catch (error) {
    context.deps.reads.missed({ key, service: "linear", words: `dependency updates: ${ticket} could not be read from the tracker (${firstLine(error)}), so the next sweep queues it`, undone: "filed dependency tickets are not queued" });
    return "unreadable";
  }
}

/** The ticket the tracker holds under `ticket`, or "absent"; the read counted under `key` answered. It reads `ticket` for the sweep's `context`. */
async function answeredTicket(context: SweepContext, ticket: string, key: string): Promise<Ticket | "absent"> {
  const read = await context.deps.source.read(ticket);
  context.deps.reads.answered(key);
  return read ?? "absent";
}

function queueFiledTicket(context: SweepContext, filing: FiledRead): void {
  const { key, entry, read } = filing;
  const { deps } = context;
  try {
    deps.queueTickets([read], deps.runChoice(), { plan: false });
    recordQueued(context, key, entry);
  } catch (error) {
    recordAddError(context, filing, error);
  }
}

function recordAddError(context: SweepContext, filing: KeyedFiled, error: unknown): void {
  const { key, entry } = filing;
  const { deps, state } = context;
  const { ticket } = entry;
  if (deps.store.get().entries.some((queuedEntry) => queuedEntry.ticket.key === ticket)) {
    state.tickets[key] = { ...entry, queued: true };
    deps.log(`dependency updates: queued ${ticket} for ${key}, though the add said ${firstLine(error)}`);
  } else refuse(context, { key, ticket, refusal: `the queue refused ${ticket}: ${firstLine(error)}`, reasked: entry.reasked === true });
}

function recordQueued(context: SweepContext, key: string, entry: Filed): void {
  const { state } = context;
  state.tickets[key] = { ...entry, queued: true };
  context.deps.log(`dependency updates: queued ${entry.ticket} for ${key}`);
}
