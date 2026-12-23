/**
 * The instance is the queue's one writer, and the pool runs in this process.
 * It binds 127.0.0.1, serves no page and answers only a request carrying its key, which is sent as `x-ticket-token`.
 * A `Host` that is not this server's is refused, which stops a DNS-rebinding page from reaching it.
 * A browser's cookie opens nothing here, and nothing secret goes in a URL.
 * The Linear key never leaves this process.
 */
import { createKeeper, type Keeper } from "../accepted-writes/keeper.ts";
import { unwatched } from "../accepted-writes/scope.ts";
import type { IncomingMessage, ServerResponse } from "node:http";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { hasPlan } from "../board-view/view-types-and-filters.ts";
import { effectiveTerminal } from "../../install/terminal.ts";
import { createPool } from "../pool.ts";
import { boardWrites } from "../person-writes.ts";
import type { QueuedWritten } from "../pool-context.ts";
import { log } from "../pool-state.ts";
import { defaultDrainStore, updateNoteOf } from "../pool-drain.ts";
import { runningToolVersion, toolDir } from "../../install/tool-versions.ts";
import { nextVersion, toolFolderReads } from "../update-next.ts";
import { queueOnChoice, type QueuedChoice } from "../queue/queue-rechoose.ts";
import { markQueuedBy, type QueuedOrigin } from "../queue/run-log.ts";
import { enqueue, find, type PlanFirst, type RunChoice } from "../queue/queue-entries-and-outcomes.ts";
import type { QueueAfter } from "../queue/queue-after-writing.ts";
import { claimantOf, hostFilePath, plansInBatches } from "../settings.ts";
import { pluginsApi } from "../plugins-api.ts";
import type { Json } from "../local-http.ts";
import type { Ticket } from "../source.ts";
import { findingKeys } from "../board-filing/descent/chains.ts";
import { instanceReadiness } from "../readiness.ts";
import { answerKeyed, plansOf, readChoice, trackerReads } from "../read-routes.ts";
import { openQueueFiles } from "../queue-store/files.ts";
import { createQueueStore } from "../queue-store/store.ts";
import type { Board, BoardDeps } from "./board-types.ts";
import { checkedForQueue, STOPPED_BEFORE_QUEUEING } from "./queue-taken.ts";
import { routeRequest } from "./route-table.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const BIN = join(HERE, "..", "..", "bin.ts");

/**
 * The request handler, with every dependency named, so a test drives it without a socket.
 * A new-ticket run queues its tickets through the board's own checks, which exist once this function returns, and the pool calls them only as a run ends.
 * Every queue add goes through `queueTickets`, the one place it is made.
 * The returned `known`, `terminalAddress` and `update` are what the board thread's snapshot reads, and `queueWritten` is returned so a test drives it as the pool does.
 * `readiness` is returned so a test can wait for its background scoring.
 *
 * @param deps the dependencies the board is made from, each of which a test may replace
 */
export function createBoard(deps: BoardDeps) {
  const { settings, source, codeHost, key } = deps;
  const now = deps.now ?? Date.now;
  const files = openQueueFiles({ path: deps.queuePath, max: settings.max, log });
  const store = createQueueStore(files.queue, { save: files.save, changed: deps.queueChanged, err: log });
  const queueWritten = (keys: readonly string[], after: QueueAfter, stillWanted: () => boolean): Promise<QueuedWritten> => queueWrittenOf({ board, keys, after, stillWanted });
  const pool = deps.pool ?? createPool(store, { queueWritten, ...deps.poolDeps, settings, source, codeHost, hook: { node: process.execPath, bin: BIN } });
  const known = { tickets: new Map<string, Ticket>(), claims: new Map<string, string>() };
  let claimantName: string | undefined;
  const claimant = (): string => (claimantName ??= claimantOf(settings));
  let warnedNoName = false;

  async function terminalAddress(): Promise<string | null> {
    const ports = deps.exposure?.ports() ?? null;
    if (deps.exposure === undefined || ports === null) return settings.terminal;
    const name = await deps.exposure.machineName();
    if (name === null && !warnedNoName) {
      warnedNoName = true;
      process.stderr.write("ticket:serve: the exposure cannot name this machine (is it running?), so the board is handed the stored terminal address\n");
    }
    return effectiveTerminal(settings.terminal, name === null ? null : deps.exposure.terminal({ name, port: ports.terminal }));
  }

  const wake = () => { boardWrites.background(() => { unwatched(() => { void pool.tick(); }); }); };
  function queueTickets(tickets: readonly Ticket[], choice: RunChoice, { plan, again = false, keepExisting = false, origin }: { plan: boolean; again?: boolean; keepExisting?: boolean; origin?: QueuedOrigin }): readonly QueuedChoice[] {
    const first = plan ? planFirst(tickets) : null;
    const queue = store.get();
    const queued = again ? queueOnChoice(queue, { tickets, choice, now: now(), planFirst: first, keepExisting }) : { queue: enqueue(queue, tickets, choice, now(), first), choices: [] };
    const added = tickets.filter((ticket) => find(queue, ticket.key) === undefined).map(({ key }) => key);
    store.set(origin === undefined ? queued.queue : markQueuedBy(queued.queue, added, { ...origin, findings: findingKeys(settings.stateDir, queued.queue.entries) }));
    wake();
    return queued.choices;
  }
  const plans = plansOf(settings, source);

  function planFirst(tickets: readonly Ticket[]): PlanFirst | null {
    if (!plans || settings.plan === null) return null;
    const pattern = new RegExp(settings.plan);
    const { planModel, planEffort } = readChoice(deps.choicePath);
    return { keys: new Set(tickets.filter((ticket) => !hasPlan(ticket, pattern)).map((ticket) => ticket.key)), choice: { model: planModel, effort: planEffort },
      batch: plansInBatches(settings.planner) };
  }

  const plugins = pluginsApi({ hostPath: deps.hostPath ?? hostFilePath(), settings, seam: deps.plugins, warm: deps.warmPlugins });
  const update = updateReader(deps, store);
  const paths = { hostPath: deps.hostPath, queuePath: deps.queuePath, choicePath: deps.choicePath, pluginRecord: deps.poolDeps?.pluginRecord };
  const readiness = instanceReadiness(settings.stateDir, deps.askReadiness);
  const board: Board = { deps, settings, source, store, pool, now, known, claimant, plans, paths, update, wake, queueTickets, terminalAddress, plugins, readiness, health: deps.health, ...trackerReads(source, settings) };

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    return answerKeyed(request, response, { port: settings.port, key, api });
  }

  const writes = keeperOf({ queuePath: deps.queuePath, limits: deps.writeLimits, now, run: (path, body) => routeRequest(board, store, { method: "POST", path, body, query: new URLSearchParams() }) });

  async function api(method: string, path: string, body: Json, query = new URLSearchParams()): Promise<[number, unknown]> {
    const within = Number(query.get("answerWithin"));
    const inTime = method === "POST" && within > 0 ? writes.answer(path, body, within) : undefined;
    return inTime ?? routeRequest(board, store, { method, path, body, query });
  }

  return { handle, api, resumeWrites: writes.resume, pool, store, queueTickets, queueWritten, wake, plugins, known, terminalAddress, update, readiness };
}

/** The keeper of the writes this board accepted, those a POST with `answerWithin` asks for (HEY-272), saved beside the queue file at `queuePath`, told the time by `now`, with `limits` in place of its own, running each route by `run`. */
function keeperOf({ queuePath, limits, now, run }: Readonly<{ queuePath: string; limits: BoardDeps["writeLimits"]; now: () => number; run: (path: string, body: Json) => Promise<[number, unknown]> }>): Keeper {
  return createKeeper({ ...limits, path: join(dirname(queuePath), "accepted-writes.json"), now, run: (path, body) => run(path, body as Json) });
}

/**
 * A new-ticket run's tickets queued as the run ends (A11-420): checked as `POST /api/queue` checks them, and added by `queueTickets` on the choice the request was stamped with. A
 * refusal, `refuseTaken`'s or the one `enqueue` throws (`refuseParents` and the rest), is answered as its sentence. A ticket that cannot be read throws. `stillWanted` is asked once the
 * tracker has been read, just before the add, which nothing can come between: a request stopped while its tickets were being read queues none.
 *
 * @param request the request, with the fields named below
 * @param request.board the board the tickets are queued on
 * @param request.keys the keys of the tickets to queue
 * @param request.after the choice the tickets are queued on, and whether they are planned first
 * @param request.stillWanted answers whether the request still wants its tickets queued
 */
async function queueWrittenOf({ board, keys, after, stillWanted }: Readonly<{ board: Board; keys: readonly string[]; after: QueueAfter; stillWanted: () => boolean }>): Promise<QueuedWritten> {
  const taken = await checkedForQueue(board, keys);
  if (taken.refusal !== null) return { refused: taken.refusal.error };
  if (!stillWanted()) return { refused: STOPPED_BEFORE_QUEUEING };
  const refused = queueOrRefuse(board, taken.tickets, after);
  if (refused !== undefined) return { refused };
  return { queued: taken.tickets.length };
}

function queueOrRefuse(board: Board, tickets: readonly Ticket[], { model, effort, plan }: QueueAfter): string | undefined {
  try {
    board.queueTickets(tickets, { model, effort }, { plan });
    return undefined;
  } catch (err) {
    return String((err as Error)?.message ?? err);
  }
}

/**
 * What the board is told of the update: the version this instance runs, the breaking update that drains, read from the drain record each time it is asked (A11-169), and `next`, the version a
 * normal or breaking update is moving to while `atomaut update` holds its lock (A11-217), which the page reads to know a restart is an update's. A checkout install has no tool folder, so no `next`.
 * A folder that cannot be read while an update builds does not fail the queue read, so the page then has no target.
 *
 * @param deps the dependencies the board was made with
 * @param store the queue's store, read for the drain's note
 */
function updateReader(deps: BoardDeps, store: Pick<Board["store"], "get">): Board["update"] {
  const drainStore = deps.poolDeps?.drain ?? defaultDrainStore();
  const version = deps.version === undefined ? runningToolVersion() : deps.version;
  const reads = toolFolderReads(toolDir(process.env, homedir()));
  const next = deps.next ?? (() => nextVersion(version, reads));
  return () => ({ version, note: updateNoteOf(drainStore.read(), store.get()), next: nextOrNull(next) });
}

function nextOrNull(next: () => string | null): string | null {
  try {
    return next();
  } catch {
    return null;
  }
}
