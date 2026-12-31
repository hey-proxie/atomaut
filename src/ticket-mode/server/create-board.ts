/**
 * The instance is the queue's one writer, and the pool runs in this process.
 * It binds 127.0.0.1, serves no page and answers only a request carrying its key, which is sent as `x-ticket-token`.
 * A `Host` that is not this server's is refused, which stops a DNS-rebinding page from reaching it.
 * A browser's cookie opens nothing here, and nothing secret goes in a URL.
 * The Linear key never leaves this process.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { effectiveTerminal } from "../../install/terminal.ts";
import { runningToolVersion, toolDirectory } from "../../install/tool-copy/tool-versions.ts";
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { createKeeper } from "../accepted-writes/keeper.ts";
import type { Keeper } from "../accepted-writes/keeper.types.ts";
import { unwatched } from "../accepted-writes/scope.ts";
import { keepingAutoAnswers } from "../auto-answers/record.ts";
import { findingKeys } from "../board-filing/descent/chains.ts";
import type { Json } from "../board-routes/local-http.types.ts";
import { hasPlan } from "../board-view/view-types-and-filters/pick-filters.ts";
import { hostFilePath } from "../jobserver/ticket-state-directory.ts";
import { boardWrites } from "../outside-calls/person-writes.ts";
import { pluginsApi } from "../plugin-settings/plugins-api.ts";
import { createPool } from "../pool/pool.ts";
import type { QueuedWritten } from "../pool/pool-seams.types.ts";
import { log } from "../pool/pool-state.ts";
import { defaultDrainStore, updateNoteOf } from "../pool-start/pool-drain.ts";
import { queueOnChoice } from "../queue/person-actions/queue-rechoose.ts";
import type { QueueAfter } from "../queue/queue-after-writing.types.ts";
import { enqueue, find } from "../queue/queue-entries-and-outcomes.ts";
import type { PlanFirst } from "../queue/queue-entries-and-outcomes.types.ts";
import { markQueuedBy } from "../queue/run-log.ts";
import { openQueueFiles } from "../queue-store/files.ts";
import { createQueueStore } from "../queue-store/store.ts";
import { answerKeyed, readChoice, trackerReads } from "../read-routes.ts";
import type { Api } from "../read-routes.types.ts";
import { doesPlan } from "../read-routes/page-reads.ts";
import { instanceReadiness } from "../readiness/readiness.ts";
import type { TicketSettings } from "../settings/index.types.ts";
import { claimantOf } from "../settings/instance-identity.ts";
import { hasPlansInBatches } from "../settings/planning-readers.ts";
import { nextVersion, toolFolderReads } from "../ui-server/update-next.ts";
import { sayCloningStopped } from "../worktree-ready/clone-organisation.ts";
import type { Board, BoardDependencies } from "./board-types.types.ts";
import type { ClaimantRead, KeeperGiven, NextVersionRead, PlanFirstGiven, QueueTicketsGiven, QueueWritten, QueueWrittenGiven, TerminalAddressRead, Wake, WarnNow } from "./create-board.types.ts";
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
 * @param dependencies the dependencies the board is made from, each of which a test may replace
 */
export function createBoard(dependencies: BoardDependencies) {
  const queueWritten: QueueWritten = (keys, after, isStillWanted) => queueWrittenOf({ board, keys, after, isStillWanted });
  const { store, pool, queue } = queueSideOf(dependencies, queueWritten);
  const board: Board = boardOf(dependencies, { store, pool, queue });
  const writes = keeperOf({ queuePath: dependencies.queuePath, limits: dependencies.writeLimits, now: queue.now, run: (path, body) => routeRequest(board, store, { method: "POST", path, body, query: new URLSearchParams() }) });
  const api = apiOf(board, store, writes);
  return { handle: handleOf(dependencies.settings, dependencies.key, api), api, resumeWrites: writes.resume, pool, store, queueTickets: queue.queueTickets, queueWritten, wake: queue.wake, plugins: board.plugins, known: queue.known, terminalAddress: queue.terminalAddress, update: board.update, readiness: board.readiness };
}

/**
 * The store and the pool are made first, then the board's calls on the queue, in the order they were always made.
 * @param dependencies the dependencies the board is made from
 * @param queueWritten the board's queued writes, which the pool is given
 */
function queueSideOf(dependencies: BoardDependencies, queueWritten: QueueWritten) {
  const now = dependencies.now ?? Date.now;
  const store = storeOf(dependencies);
  const pool = dependencies.pool ?? createPool(store, { queueWritten, ...dependencies.poolDeps, settings: dependencies.settings, source: dependencies.source, codeHost: dependencies.codeHost, hook: { node: process.execPath, bin: BIN } });
  const known = { tickets: new Map<string, Ticket>(), claims: new Map<string, string>() };
  const claimant = claimantReader(dependencies.settings);
  const terminalAddress = terminalAddressOf(dependencies);
  const wake = wakerOf(pool);
  const plans = doesPlan(dependencies.settings, dependencies.source);
  const queueTickets = queueTicketsOf({ settings: dependencies.settings, store, choicePath: dependencies.choicePath, now, wake, plans });
  return { store, pool, queue: { now, known, claimant, plans, terminalAddress, wake, queueTickets } };
}

function storeOf(dependencies: BoardDependencies) {
  sayCloningStopped({ queuePath: dependencies.queuePath, cloneOrganisation: dependencies.settings.cloneOrganisation, say: log });
  const files = openQueueFiles({ path: dependencies.queuePath, max: dependencies.settings.max, log });
  const store = createQueueStore(files.queue, { save: files.save, changed: dependencies.queueChanged, err: log });
  return keepingAutoAnswers(store, { stateDir: dependencies.settings.stateDir, now: dependencies.now ?? Date.now, say: log });
}

function claimantReader(settings: TicketSettings): ClaimantRead {
  let claimantName: string | undefined;
  return () => (claimantName ??= claimantOf(settings));
}

function terminalAddressOf(dependencies: BoardDependencies): TerminalAddressRead {
  const warnNoName = warnOnce("ticket:serve: the exposure cannot name this machine (is it running?), so the board is handed the stored terminal address\n");
  return async () => {
    const ports = dependencies.exposure?.ports() ?? null;
    if (ports === null || dependencies.exposure === undefined) return dependencies.settings.terminal;
    const name = await dependencies.exposure.machineName();
    if (name === null) warnNoName();
    return effectiveTerminal(dependencies.settings.terminal, name === null ? null : dependencies.exposure.terminal({ name, port: ports.terminal }));
  };
}

function warnOnce(line: string): WarnNow {
  let isWarned = false;
  return () => {
    if (isWarned) return;
    isWarned = true;
    process.stderr.write(line);
  };
}

function wakerOf(pool: Board["pool"]): Wake {
  return () => {
    boardWrites.background(() => {
      unwatched(() => {
        void pool.tick();
      });
    });
  };
}

function queueTicketsOf(given: QueueTicketsGiven): Board["queueTickets"] {
  const { settings, store, choicePath, now, wake, plans } = given;
  return (tickets, choice, { plan, again = false, keepExisting = false, origin }) => {
    const first = plan ? planFirstOf(tickets, { plans, settings, choicePath }) : null;
    const queue = store.get();
    const queued = again ? queueOnChoice(queue, { tickets, choice, now: now(), planFirst: first, keepExisting, byPerson: origin === undefined }) : { queue: enqueue(queue, tickets, { choice, now: now(), planFirst: first ?? undefined }), choices: [] };
    const added = tickets.filter((ticket) => find(queue, ticket.key) === undefined).map(({ key }) => key);
    store.set(origin === undefined ? queued.queue : markQueuedBy(queued.queue, added, { ...origin, findings: findingKeys(settings.stateDir, queued.queue.entries) }));
    wake();
    return queued.choices;
  };
}

function planFirstOf(tickets: readonly Ticket[], given: PlanFirstGiven): PlanFirst | null {
  const { plans, settings, choicePath } = given;
  if (!plans || settings.plan === null) return null;
  const pattern = new RegExp(settings.plan);
  const { planModel, planEffort } = readChoice(choicePath);
  return { keys: new Set(tickets.filter((ticket) => !hasPlan(ticket, pattern)).map((ticket) => ticket.key)), choice: { model: planModel, effort: planEffort },
    batch: hasPlansInBatches(settings.planner) };
}

function boardOf(dependencies: BoardDependencies, side: ReturnType<typeof queueSideOf>): Board {
  const { store, pool, queue } = side;
  const plugins = pluginsApi({ hostPath: dependencies.hostPath ?? hostFilePath(), settings: dependencies.settings, seam: dependencies.plugins, warm: dependencies.warmPlugins });
  const update = updateReader(dependencies, store);
  const paths = { hostPath: dependencies.hostPath, queuePath: dependencies.queuePath, choicePath: dependencies.choicePath, pluginRecord: dependencies.poolDeps?.pluginRecord };
  const readiness = instanceReadiness(dependencies.settings.stateDir, dependencies.askReadiness);
  return { deps: dependencies, settings: dependencies.settings, source: dependencies.source, store, pool, ...queue, paths, update, plugins, readiness, health: dependencies.health, ...trackerReads(dependencies.source, dependencies.settings) };
}

function apiOf(board: Board, store: ReturnType<typeof storeOf>, writes: Keeper): Api {
  return async function api(method, path, given) {
    const { body, query = new URLSearchParams() } = given;
    const within = Number(query.get("answerWithin"));
    const inTime = method === "POST" && within > 0 ? writes.answer(path, body, within) : undefined;
    return inTime ?? routeRequest(board, store, { method, path, body, query });
  };
}

function handleOf(settings: TicketSettings, key: string, api: Api) {
  return async (request: IncomingMessage, response: ServerResponse): Promise<void> => answerKeyed(request, response, { port: settings.port, key, api });
}

/** The keeper of the writes this board accepted, those a POST with `answerWithin` asks for (HEY-272), saved beside the queue file at `queuePath`, told the time by `now`, with `limits` in place of its own, running each route by `run`. */
function keeperOf({ queuePath, limits, now, run }: KeeperGiven): Keeper {
  return createKeeper({ ...limits, path: join(dirname(queuePath), "accepted-writes.json"), now, run: (path, body) => run(path, body as Json) });
}

/**
 * A new-ticket run's tickets queued as the run ends (A11-420): checked as `POST /api/queue` checks them, and added by `queueTickets` on the choice the request was stamped with. A
 * refusal, `refuseTaken`'s or the one `enqueue` throws (`refuseParents` and the rest), is answered as its sentence. A ticket that cannot be read throws. `isStillWanted` is asked once the
 * tracker has been read, just before the add, which nothing can come between: a request stopped while its tickets were being read queues none.
 *
 * @param request the request, with the fields named below
 * @param request.board the board the tickets are queued on
 * @param request.keys the keys of the tickets to queue
 * @param request.after the choice the tickets are queued on, and whether they are planned first
 * @param request.isStillWanted answers whether the request still wants its tickets queued
 */
async function queueWrittenOf({ board, keys, after, isStillWanted }: QueueWrittenGiven): Promise<QueuedWritten> {
  const taken = await checkedForQueue(board, keys);
  if (taken.refusal !== null) return { refused: taken.refusal.error };
  if (!isStillWanted()) return { refused: STOPPED_BEFORE_QUEUEING };
  const refused = queueOrRefuse(board, taken.tickets, after);
  if (refused !== undefined) return { refused };
  return { queued: taken.tickets.length };
}

function queueOrRefuse(board: Board, tickets: readonly Ticket[], { model, effort, plan }: QueueAfter): string | undefined {
  try {
    board.queueTickets(tickets, { model, effort }, { plan });
    return undefined;
  } catch (error) {
    return String((error as Error)?.message ?? error);
  }
}

/**
 * What the board is told of the update: the version this instance runs, the breaking update that drains, read from the drain record each time it is asked (A11-169), and `next`, the version a
 * normal or breaking update is moving to while `atomaut update` holds its lock (A11-217), which the page reads to know a restart is an update's. A checkout install has no tool folder, so no `next`.
 * A folder that cannot be read while an update builds does not fail the queue read, so the page then has no target.
 *
 * @param dependencies the dependencies the board was made with
 * @param store the queue's store, read for the drain's note
 */
function updateReader(dependencies: BoardDependencies, store: Pick<Board["store"], "get">): Board["update"] {
  const drainStore = dependencies.poolDeps?.drain ?? defaultDrainStore();
  const version = dependencies.version === undefined ? runningToolVersion() : dependencies.version;
  const reads = toolFolderReads(toolDirectory(process.env, homedir()));
  const next = dependencies.next ?? (() => nextVersion(version, reads));
  return () => ({ version, note: updateNoteOf(drainStore.read(), store.get()), next: nextOrNull(next) });
}

function nextOrNull(next: NextVersionRead): string | null {
  try {
    return next();
  } catch {
    return null;
  }
}
