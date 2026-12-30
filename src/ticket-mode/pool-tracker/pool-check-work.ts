// @ts-check
/**
 * The follow-up tickets of the After-merge checks that need work before a verifier run can read them (HEY-470): filed and queued through the board's own new-ticket requests, and followed until they end.
 */
import { withinTime } from "../../install/time-limit.ts";
import { attemptAsync } from "../../lib/attempt.ts";
import { hasFeatures } from "../../plugins/has-features.ts";
import type { ChecksFile } from "../after-merge/checks.ts";
import { afterMergeChecksPath, changeChecks, loadChecks } from "../after-merge/store.ts";
import { awaitingWork, endWorkWithNothingToFile, forgetWorkRequests, recordWorkRequest, recordWorkTickets, settleWork, shareWork, unfiledWork, workRequest } from "../after-merge/work.ts";
import type { WaitingCheck } from "../after-merge/work.types.ts";
import { retryIdOf } from "../outside-calls/failed-retry.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import type { QueueAfter } from "../queue/queue-after-writing.types.ts";
import type { WriterRun } from "../queue/queue-entries-and-outcomes.ts";
import { READ_TIMEOUT_MS } from "../queue/waits/start-reads.ts";
import { hasFreeTicketPlace, queueBoardRequest, sayAndMark } from "./pool-check-runs/board-requests.ts";
import { freshId } from "./pool-check-runs/check-run-records.ts";
import type { Followed, WorkMemory } from "./pool-check-work.types.ts";

/** The states of the work tickets are read from the tracker at most this often. */
export const WORK_STATES_EVERY_MS = 5 * 60_000;

const memory = new WeakMap<PoolContext, WorkMemory>();
const memoryOf = (context: PoolContext): WorkMemory => {
  const held = memory.get(context) ?? { readAt: null, said: new Set<string>() };
  memory.set(context, held);
  return held;
};

/**
 * One pass over the checks that wait on work: the keys their requests filed are copied onto them, a request is queued for each piece of work none is asked for, and a check whose tickets have ended is given back to a verifier run.
 * @param context the pool's context
 */
export async function syncCheckWork(context: PoolContext): Promise<void> {
  const path = afterMergeChecksPath(context.settings.stateDir);
  changeChecks(path, shareWork);
  followWorkRequests(context, path);
  fileWorkRequests(context, path);
  await readWorkStates(context, path);
}

/**
 * Copy onto each waiting check the tickets its request filed, following its retry or a request asked again with its text, and forget a request that left the board with none.
 * @param context the pool's context
 * @param path the checks file
 */
function followWorkRequests(context: PoolContext, path: string): void {
  const requests = new Set(awaitingWork(loadChecks(path)).flatMap(({ work }) => (work.tickets === undefined && work.request !== undefined ? [work.request] : [])));
  const followed: Followed = { filed: new Map(), nothing: new Map(), gone: new Set(), moved: new Map() };
  for (const request of requests) followRequest(context, request, followed);
  changeChecks(path, (file) => followedChecks(file, followed));
}

/**
 * The file with what became of the requests recorded on the checks that wait on them.
 * @param file the checks file
 * @param followed what the requests read in this sweep came to
 */
function followedChecks(file: ChecksFile, followed: Followed): ChecksFile {
  const ended = endWorkWithNothingToFile(recordWorkTickets(file, followed.filed), followed.nothing);
  return forgetWorkRequests(movedRequests(ended, followed.moved), followed.gone);
}

/**
 * The file with each waiting check of a request that was asked again holding the new one, so dismissing the old run does not file the work twice.
 * @param file the checks file
 * @param moved the new request by the old one
 */
function movedRequests(file: ChecksFile, moved: ReadonlyMap<string, string>): ChecksFile {
  let next = file;
  for (const [from, to] of moved) next = recordWorkRequest(next, awaitingWork(next).filter(({ work }) => work.request === from).map(({ id }) => id), to);
  return next;
}

/**
 * Note what became of one request: the tickets a run of it filed, the newer run it was asked again as, or that no run of it is left.
 * @param context the pool's context
 * @param request the writer run id the checks hold
 * @param followed what the requests read so far came to
 */
function followRequest(context: PoolContext, request: string, followed: Followed): void {
  const writers = context.store.get().writers ?? [];
  const own = writers.find(({ id }) => id === retryIdOf(request)) ?? writers.find(({ id }) => id === request);
  if (own === undefined) return void followed.gone.add(request);
  const asked = writers.filter((run) => run.mode === "quick" && run.request === own.request);
  const run = asked.findLast(({ tickets }) => tickets.length > 0) ?? asked.at(-1) ?? own;
  if (run.id !== request && run.id !== retryIdOf(request)) followed.moved.set(request, run.id);
  if (run.phase !== "finished") return;
  if (run.nothingToFile !== undefined) return void followed.nothing.set(request, run.nothingToFile);
  if (run.tickets.length > 0) followed.filed.set(request, run.tickets.map(({ key }) => key));
  sayStuck(memoryOf(context).said, run);
}

/**
 * Say once why a finished request leaves its checks waiting with nothing under way: it filed no ticket, or filed one the board did not queue.
 * @param said what was said already
 * @param run the finished request
 */
function sayStuck(said: Set<string>, run: WriterRun): void {
  if (run.tickets.length === 0) return sayAndMark(said, `${run.id}:none`, `the request ${run.id} for the work an After-merge check needs filed no ticket${run.failure === undefined ? "" : ` (${run.failure})`}: ask it again, or dismiss it and the board files it anew`);
  const { afterWriting } = run;
  if (afterWriting !== undefined && "notQueued" in afterWriting) sayAndMark(said, `${run.id}:unqueued`, `the ticket for the work an After-merge check needs was filed by ${run.id} and not queued, so queue it: ${afterWriting.notQueued}`);
}

/**
 * Queue one new-ticket request for each piece of work no ticket is asked for, whose tickets are queued and planned first.
 * @param context the pool's context
 * @param path the checks file
 */
function fileWorkRequests(context: PoolContext, path: string): void {
  const unfiled = unfiledWork(loadChecks(path));
  for (const checks of unfiled) fileWorkRequest(context, path, checks);
}

/**
 * Queue the request of one piece of work, when the machine has a ticket writer and a place is free; a machine with no writer says so once.
 * @param context the pool's context
 * @param path the checks file
 * @param checks the checks that need the work
 */
function fileWorkRequest(context: PoolContext, path: string, checks: readonly WaitingCheck[]): void {
  const { said } = memoryOf(context);
  const { writer } = context.settings;
  const ids = checks.map(({ id }) => id);
  if (writer === null) return sayAndMark(said, ids[0], `${ids.join(", ")}: its After-merge line needs work, and this machine names no tickets.writer to file the ticket for it`);
  if (!hasFreeTicketPlace(context)) return;
  const id = freshId(context, "f");
  const failure = queueBoardRequest(context, { id, writer, requestOf: () => workRequest(checks), queueAfter: queueAfterOf(context) });
  if (failure !== null) return sayAndMark(said, `${ids[0]}:queue`, `the ticket for the work ${ids.join(", ")} needs could not be queued, and is tried again at the next refresh: ${failure}`);
  changeChecks(path, (file) => recordWorkRequest(file, ids, id));
}

/**
 * How the work ticket is queued once it is filed: planned first, on the person's saved choice. Undefined on a board that cannot queue, which leaves the ticket in the backlog and says so once.
 * @param context the pool's context
 */
function queueAfterOf(context: PoolContext): QueueAfter | undefined {
  const { runChoice, queueWritten } = context.deps;
  if (runChoice !== undefined && queueWritten !== undefined) return { ...runChoice(), plan: true };
  sayAndMark(memoryOf(context).said, "cannot-queue", "this board cannot queue the ticket for the work an After-merge check needs: it stays in the backlog");
  return undefined;
}

/**
 * Read where the work tickets stand, all in one call, and settle the checks whose tickets have ended. A read that fails changes nothing.
 * @param context the pool's context
 * @param path the checks file
 */
async function readWorkStates(context: PoolContext, path: string): Promise<void> {
  const keys = [...new Set(awaitingWork(loadChecks(path)).flatMap(({ work }) => work.tickets ?? []))];
  if (keys.length === 0 || isReadRecently(context)) return;
  const { source } = context;
  if (!hasFeatures(source, "stateTypes")) return sayAndMark(memoryOf(context).said, "no-states", "this tracker cannot say where a ticket stands, so the After-merge checks that wait on work stay open");
  memoryOf(context).readAt = context.now();
  const read = await attemptAsync(() => withinTime(context.deps.readMs ?? READ_TIMEOUT_MS, `the tracker's read of the state of ${keys.join(", ")}`, source.stateTypes(keys)));
  if (read.ok) changeChecks(path, (file) => settleWork(file, read.value, context.now()));
  else log(`the work tickets of the After-merge checks could not be read: ${messageOf(read.error)}`);
}

/**
 * Whether the states were read less than {@link WORK_STATES_EVERY_MS} ago.
 * @param context the pool's context
 */
function isReadRecently(context: PoolContext): boolean {
  const { readAt } = memoryOf(context);
  return readAt !== null && context.now() - readAt < WORK_STATES_EVERY_MS;
}
