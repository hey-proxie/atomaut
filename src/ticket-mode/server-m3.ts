/**
 * Split out of `src/ticket-mode/server.ts` so every part stays within 500 lines (max-lines burndown, module 24 declarations).,Moved: AFTER_WRITING, BIN, HERE, PERSON_ONLY_FIELDS, TICK_MS, agentWriterRequest, checkGhWrapperAtStart, createBoard, dependencyUpdatesOf, heldStarts, idleBlockersOf, idleFillOf, newTicketRequest, postRoute, pressureGuardOf, pressureWatchOf, queueAfterOf, queueWrittenOf, queuedWriterRequest, retroOf, routeApi, runStartupProgram, unroutedWaitsOf, writerRoute. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { availableParallelism, loadavg } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { attempt } from "../lib/attempt.ts";
import { hasPlan } from "./board-view/view-types-and-filters.ts";
import { effectiveTerminal } from "../install/terminal.ts";
import { createPool } from "./pool.ts";
import { boardWrites } from "./person-writes.ts";
import { mcpRoutes } from "./mcp-routes.ts";
import type { QueuedWritten } from "./pool-context.ts";
import { log } from "./pool-state.ts";
import { queueOnChoice, type QueuedChoice } from "./queue/queue-rechoose.ts";
import { markQueuedBy, type QueuedOrigin } from "./queue/run-log.ts";
import {
  enqueue, find, type PlanFirst, type RunChoice,
} from "./queue/queue-entries-and-outcomes.ts";
import type { QueueAfter } from "./queue/queue-after-writing.ts";
import { WRITER_REQUEST_CHARS } from "./writer-limits.ts";
import { isTrackerFull } from "./board-filing/agent-hold.ts";
import { loadLedger } from "./board-filing/ledger.ts";
import { agentName, queueAgentWriterRequest } from "./board-filing/writer-requests.ts";
import { type Placement } from "./writer-placement.ts";
import { loadQueue, queueWriter, saveQueue } from "./queue.ts";
import { claimantOf, hostFilePath, plansInBatches } from "./settings.ts";
import { pluginsApi } from "./plugins-api.ts";
import type { Json } from "./local-http.ts";
import type { Ticket } from "./source.ts";
import { liveMemorySeams } from "./host-memory/reading.ts";
import { fleetWatch } from "./host-pressure/fleet-drivers.ts";
import { Relief } from "./host-pressure/relief.ts";
import { liveProcessReads, signalProcess } from "./host-pressure/run-processes.ts";
import { PressureWatch } from "./host-pressure/watch.ts";
import { budgetRoute } from "./budget-route.ts";
import type { KeySource } from "./host-pressure/run-keys.ts";
import { Jobserver, unitOfProcess } from "./jobserver/service.ts";
import { boardDependencySweep } from "./dependency-updates/board.ts";
import { idleBlockerSweep } from "./idle-blockers.ts";
import { idleFillSweep } from "./idle-fill/sweep.ts";
import { fileLedger } from "./idle-fill/ledger.ts";
import { loadSignals, setSignals } from "./board-signals/store.ts";
import { askClaude, retroSweep } from "./retro/retro-job.ts";
import { realExecAsync } from "../plugins/real-seams.ts";
import { boardUnroutedWaits, type WaitSweep } from "./unrouted-waits/board.ts";
import { instanceReadiness } from "./readiness.ts";
import {
  answerKeyed, plansOf, readChoice, readinessAnswer, readRoute, type SavedChoice, terminalRunFor,
  trackerReads, writersViewOf,
} from "./read-routes.ts";
import { createQueueStore, onceSaved } from "./queue-store/store.ts";
import {
  dismissFinishedRoute, maxRoute, pausedRoute, pluginActionRoute, publishRoute, recordFix,
  requestMode, runNodeProgram, storeRoute, updateReader, writerChoice, writerPlacement,
  writerRunAction,
} from "./server-m1.ts";
import type { Board, BoardDeps } from "./server-m1.ts";
import {
  STARTUP_PROGRAM, STOPPED_BEFORE_QUEUEING, checkedForQueue, choiceRoute, grillTicketRoute,
  heldRepoRoutes, mcpDepsOf, queueActionRoute, queueChildrenRoute, queueRoute, settingsEditRoute,
  terminalPairRoute, trackerLabelOf, writerForm,
} from "./server-m2.ts";

const HERE = dirname(fileURLToPath(import.meta.url));

const BIN = join(HERE, "..", "bin.ts");

export const TICK_MS = 30_000;

/** What `POST /api/writer`'s `after` may be (A11-420): leave the tickets in the backlog, the default, or queue them once the run ends cleanly. */
const AFTER_WRITING = ["backlog", "queue"] as const;

/**
 * The instance's jobserver and the pressure guard it hands each look to (HEY-143), for the state at `stateDir`. `board` gives the board once it is made, and `keys` what runs are named by.
 *
 * @param stateDir the board's state directory
 * @param board the board, once it is made
 * @param named what runs are named by, and where the fleet client's argv is read
 * @param named.keys what runs are named by
 * @param named.fleetCommand the argv of the fleet client (`tickets.fleetCommand`), which marks a run that drives the fleet
 */
export function pressureGuardOf(stateDir: string, board: () => ReturnType<typeof createBoard>, named: Readonly<{ keys: () => Omit<KeySource, "reviewers">; fleetCommand: () => readonly string[] }>): Readonly<{ jobserver: Jobserver; relief: Relief }> {
  const log = (line: string): void => void process.stderr.write(`ticket:serve: ${line}\n`);
  const relief = new Relief({ stateDir, log, sliceDir: liveMemorySeams().sliceDir, write: (path, text) => writeFile(path, text), ownUnit: unitOfProcess(process.pid),
    phaseOf: (unit) => board().pool.phaseOfRun?.(unit) ?? null, tell: (unit, text) => void board().pool.tellRun?.(unit, text),
    fleet: fleetWatch({ processes: liveProcessReads(liveMemorySeams().sliceDir).processes, fleetCommand: named.fleetCommand, waitsOnJob: (unit) => board().pool.waitsOnFleetJob?.(unit) ?? false, now: Date.now }) });
  const watch = pressureWatchOf({ stateDir, log, relief, board });
  const jobserver = new Jobserver({ stateDir, log, keys: () => ({ ...named.keys(), reviewers: board().pool.reviewerRunKeys?.() }),
    onSample: async (sample, state) => { await relief.onSample(sample, state); await watch.onSample(sample); } });
  return { jobserver, relief };
}

/**
 * The pressure watch (HEY-159) over the instance's seams: the board's held starts, the runs' processes as `/proc` shows them, and the signals to send to one.
 *
 * @param parts what the watch is made from
 * @param parts.stateDir the board's state directory, where its signals are written
 * @param parts.log where the watch says what it did
 * @param parts.relief the relief, which says which runs are frozen
 * @param parts.board the board, once it is made
 */
function pressureWatchOf({ stateDir, log, relief, board }: Readonly<{ stateDir: string; log: (line: string) => void; relief: Relief; board: () => ReturnType<typeof createBoard> }>): PressureWatch {
  return new PressureWatch({
    stateDir, log, ...liveProcessReads(liveMemorySeams().sliceDir), signal: signalProcess,
    held: () => heldStarts(board),
    frozen: () => relief.frozen().map(({ unit }) => unit),
    stopped: (unit, body) => board().pool.noteCommandStopped?.(unit, body),
    tell: (unit, text) => void board().pool.tellRun?.(unit, text),
  });
}

/**
 * How many starts wait on the host, or none before the board is made.
 *
 * @param board the board, once it is made
 */
function heldStarts(board: () => ReturnType<typeof createBoard>): number {
  const read = attempt(() => board().pool.heldForFit?.().length ?? 0);
  return read.ok ? read.value : 0;
}

/**
 * THE `gh` WRAPPER AT START-UP (A11-84): the installed wrapper is checked before the pool is made, because every worker's `gh` and the reviewer's token mint depend on
 * it. The check logs a divergence LOUDLY and re-renders the wrapper through the one guarded writer, and a refused re-render is logged and the instance starts anyway.
 * A child that cannot be run at all is logged here, so the instance never runs silent.
 */
export async function checkGhWrapperAtStart({ err = (line: string) => process.stderr.write(line), run = runStartupProgram }:
    { err?: (line: string) => void; run?: (program: string) => Promise<{ status: number | null; error?: Error }> | { status: number | null; error?: Error } } = {}): Promise<void> {
  const child = await run(STARTUP_PROGRAM);
  if (child.error === undefined && child.status === 0) return;
  const why = child.error?.message ?? `the check exited ${child.status}`;
  err(`ERROR gh wrapper: cannot be checked (${why.split("\n")[0]}), so the instance does not know its App identity is in place\n`);
}

const runStartupProgram = (program: string): Promise<{ status: number | null; error?: Error }> => runNodeProgram(program, 120_000);

/** The fields of a person's request an agent's request may not carry: an agent's is quick and auto placed, with nothing for the writer to be told to place. */
const PERSON_ONLY_FIELDS = ["repo", "project", "goal", "priority", "parent", "queueAfter"] as const;

/** The daily retro's sweep over a board made by {@link createBoard} (A11-432): it reads the queue's run logs and asks `claude` without holding the loop. `serve` schedules it with the feedback sweeps. */
export function retroOf(board: Pick<ReturnType<typeof createBoard>, "store">, deps: BoardDeps): () => Promise<void> {
  const { settings } = deps;
  return retroSweep({
    on: () => settings.lessons === true, stateDir: settings.stateDir, runLog: () => board.store.get().runLog ?? {}, ask: askClaude(realExecAsync, settings.stateDir),
    now: deps.now ?? Date.now, log: (line) => process.stderr.write(`ticket:serve: ${line}\n`),
  });
}

/**
 * The sweep over a ticket that holds queued runs back, is In Progress and has no run (A11-347), over a board made by {@link createBoard}: it completes the ticket whose pull requests all merged, one of them closing it, and queues
 * any other on the saved choice. `serve` schedules it with the feedback sweeps (`startFeedbackSweeps`).
 */
export function idleBlockersOf(board: Pick<ReturnType<typeof createBoard>, "store" | "queueTickets">, deps: BoardDeps): () => Promise<void> {
  const { settings, source } = deps;
  return idleBlockerSweep({
    source, store: board.store, queueTickets: board.queueTickets, takenStates: settings.takenStates, claimant: () => claimantOf(settings),
    runChoice: () => { const { model, effort } = readChoice(deps.choicePath); return { model, effort }; }, log: (line) => process.stderr.write(`ticket:serve: ${line}\n`),
  });
}

/**
 * The idle fill's sweep (A11-559), over a board made by {@link createBoard}: free slots that have stayed free for more than 15 minutes with nothing queued able to start are filled from the tracker's ready tickets, by priority then age,
 * on the saved choice, within `tickets.idleFill.perDay` a UTC day. `serve` schedules it with the feedback sweeps (`startFeedbackSweeps`).
 * @param board the board's store, its one queue add and its pool
 * @param deps what the board was made with: the tracker, the settings, the clock, the saved choice's file and the pool's host reading
 */
export function idleFillOf(board: Pick<ReturnType<typeof createBoard>, "store" | "queueTickets" | "pool">, deps: BoardDeps): () => Promise<void> {
  const { settings, source } = deps;
  const host = deps.poolDeps?.load ?? (() => ({ load: loadavg()[0], cores: availableParallelism() }));
  return idleFillSweep({
    source, store: board.store, queueTickets: board.queueTickets, settings: () => settings.idleFill, ticketLabel: () => trackerLabelOf(settings), clones: () => Object.keys(settings.clones),
    takenStates: settings.takenStates, claimant: () => claimantOf(settings), host, held: () => (board.pool.held?.() ?? null) !== null || board.pool.holdsForPressure?.() === true, now: deps.now ?? Date.now, ledger: fileLedger(settings.stateDir),
    runChoice: () => { const { model, effort } = readChoice(deps.choicePath); return { model, effort }; },
    signals: (signals) => setSignals(settings.stateDir, "idle-fill", signals), log: (line) => process.stderr.write(`ticket:serve: ${line}\n`),
  });
}

/**
 * The sweep for the health signal `unrouted-human-wait` (A11-461), over a board made by {@link createBoard}: it fires the signal for a wait on a person that names no item of the escalation list, and files, or comments on, the ticket of its kind. Its `requests`
 * go to the dependency sweep ({@link dependencyUpdatesOf}), which asks the writer for them. `serve` schedules `sweep` with the feedback sweeps.
 */
export function unroutedWaitsOf(board: Pick<ReturnType<typeof createBoard>, "store">, deps: BoardDeps): WaitSweep {
  return boardUnroutedWaits({ store: board.store, source: deps.source, queuePath: deps.queuePath, stateDir: deps.settings.stateDir, now: deps.now ?? Date.now });
}

/**
 * The sweep that turns a Dependabot major, or a group that stays red, into a ticket by the writer path (A11-255), over a board made by {@link createBoard}. `serve` schedules it with the feedback sweeps
 * (`startFeedbackSweeps`).
 */
export function dependencyUpdatesOf(board: Pick<ReturnType<typeof createBoard>, "store" | "queueTickets" | "wake">, deps: BoardDeps, waits?: Pick<WaitSweep, "requests">): () => Promise<void> {
  const { settings, source, codeHost, queuePath, repositories } = deps;
  return boardDependencySweep({ settings, source, codeHost, queuePath, repositories, store: board.store, queueTickets: board.queueTickets, wake: board.wake, choice: () => readChoice(deps.choicePath), now: deps.now ?? Date.now, ...(waits === undefined ? {} : { moreRequests: waits.requests }) });
}

/** The request handler, with every dependency named, so a test drives it without a socket. */
export function createBoard(deps: BoardDeps) {
  const { settings, source, codeHost, key } = deps;
  const now = deps.now ?? Date.now;
  const store = createQueueStore(loadQueue(deps.queuePath, settings.max), { save: (queue) => saveQueue(deps.queuePath, queue), changed: deps.queueChanged, err: log });
  // A new-ticket run queues its tickets through the board's own checks (A11-420), which exist once the board does: the pool calls this only as a run ends.
  const queueWritten = (keys: readonly string[], after: QueueAfter, stillWanted: () => boolean): Promise<QueuedWritten> => queueWrittenOf(board, keys, after, stillWanted);
  const pool = deps.pool ?? createPool(store, { queueWritten, ...deps.poolDeps, settings, source, codeHost, hook: { node: process.execPath, bin: BIN } });
  const known = { tickets: new Map<string, Ticket>(), claims: new Map<string, string>() };
  let claimantName: string | undefined;
  const claimant = (): string => (claimantName ??= claimantOf(settings));
  let warnedNoName = false;

  /**
   * The terminal address the page is handed. Served under a name by the exposure, it is the exposure's address unless the stored one names another machine. When the exposure serves
   * the terminal and cannot name this machine, the stored address is handed over, and the reason is logged once.
   */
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

  const wake = () => { boardWrites.background(() => { void pool.tick(); }); };
  /**
   * Add tickets to the queue as Queue does, with `choice`, and planned first when `plan` is on, then wake the pool. The one place a queue add is made. A ticket already on the
   * queue is left as it is, unless `again` is set, which is a person's Queue: it is queued again on `choice` (A11-543), unless `keepExisting` is set, which leaves it on the choice it has. The choices answer each ticket as the queue holds it now.
   * With an `origin` (the idle fill, A11-559) the `queued` event of each ticket this adds says the board queued it, and why.
   */
  function queueTickets(tickets: readonly Ticket[], choice: RunChoice, { plan, again = false, keepExisting = false, origin }: { plan: boolean; again?: boolean; keepExisting?: boolean; origin?: QueuedOrigin }): readonly QueuedChoice[] {
    const first = plan ? planFirst(tickets) : null;
    const queue = store.get();
    const queued = again ? queueOnChoice(queue, { tickets, choice, now: now(), planFirst: first, keepExisting }) : { queue: enqueue(queue, tickets, choice, now(), first), choices: [] };
    const added = tickets.filter((ticket) => find(queue, ticket.key) === undefined).map(({ key }) => key);
    store.set(origin === undefined ? queued.queue : markQueuedBy(queued.queue, added, origin));
    wake();
    return queued.choices;
  }
  const plans = plansOf(settings, source);

  /**
   * Which of `tickets` to plan before they are worked, and on what: each without a plan of its own, when this board plans at all. They are
   * planned together when the planner plans batches.
   */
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

  async function api(method: string, path: string, body: Json, query = new URLSearchParams()): Promise<[number, unknown]> {
    return boardWrites.during({ method, path }, () => {
      const answer = routeApi(board, method, path, body, query);
      return method === "GET" ? answer : onceSaved(store, answer);
    });
  }

  // `known`, `terminalAddress` and `update` are what the board thread's snapshot reads, and where a forwarded write's copies of the page's tickets are kept (`board-thread.ts`).
  // `queueWritten` is the pool's way to queue a new-ticket run's tickets (A11-420), returned so a test of the board drives it as the pool does.
  // `readiness` is returned so a test of the board can wait for its background scoring (A11-443).
  return { handle, api, pool, store, queueTickets, queueWritten, wake, plugins, known, terminalAddress, update, readiness };
}

/**
 * A new-ticket run's tickets queued as the run ends (A11-420): checked as `POST /api/queue` checks them, and added by `queueTickets` on the choice the request was stamped with. A
 * refusal, `refuseTaken`'s or the one `enqueue` throws (`refuseParents` and the rest), is answered as its sentence. A ticket that cannot be read throws. `stillWanted` is asked once the
 * tracker has been read, just before the add, which nothing can come between: a request stopped while its tickets were being read queues none.
 */
async function queueWrittenOf(board: Board, keys: readonly string[], { model, effort, plan }: QueueAfter, stillWanted: () => boolean): Promise<QueuedWritten> {
  const taken = await checkedForQueue(board, keys);
  if (taken.refusal !== null) return { refused: taken.refusal.error };
  if (!stillWanted()) return { refused: STOPPED_BEFORE_QUEUEING };
  try {
    board.queueTickets(taken.tickets, { model, effort }, { plan });
  } catch (err) {
    return { refused: String((err as Error)?.message ?? err) };
  }
  return { queued: taken.tickets.length };
}

/** The route table: each request is answered by the first group that names its method and path, and a path none names is a 404. */
async function routeApi(board: Board, method: string, path: string, body: Json, query: URLSearchParams): Promise<[number, unknown]> {
  return (await readRoute(board, method, path, query))
    ?? (await postRoute(board, method, path, body))
    ?? (await writerRoute(board, method, path, body))
    ?? (await settingsEditRoute(board, method, path, body))
    ?? (await pluginActionRoute(board, method, path, body))
    ?? (await queueActionRoute(board, method, path, body))
    ?? (await heldRepoRoutes(board, { method, path, body }))
    ?? (await mcpRoutes(mcpDepsOf(board), method, path, body, query))
    ?? budgetRoute(board.deps.budget, method, path)
    ?? readinessAnswer(board, method, path, body)
    ?? storeRoute(board, { method, path, body, query })
    ?? [404, { error: `no route ${method} ${path}` }];
}

/** The new-ticket request routes: a request is queued, and a run is stopped or dismissed. The board makes the tickets when a run's drafts are read. */
async function writerRoute(board: Board, method: string, path: string, body: Json): Promise<[number, unknown] | undefined> {
  if (method === "POST" && path === "/api/writer") return newTicketRequest(board, body);
  if (method === "POST" && path === "/api/grill-ticket") return grillTicketRoute(board, body);
  if (method === "POST" && path === "/api/writer/dismiss-finished") return dismissFinishedRoute(board, body);
  const writer = /^\/api\/writer\/([A-Za-z0-9_-]+)\/(stop|dismiss)$/.exec(path);
  if (method === "POST" && writer) return writerRunAction(board, writer[1], writer[2]);
  return undefined;
}

/**
 * A new-ticket request: a run of the ticket writer, which leaves drafts, and the board makes a ticket from each one when the run ends. An agent's request goes to the agent filing hold,
 * and the mode, the form and the placement are checked here; the run itself is queued by `queuedWriterRequest`, on the choice the request was stamped with.
 *
 * @param board the board the request is queued on
 * @param body the request as the route was sent it
 */
async function newTicketRequest(board: Board, body: Json): Promise<[number, unknown]> {
  const { settings } = board;
  if (settings.writer === null) throw new Error("this machine names no tickets.writer, so it writes no tickets: name one in the host file");
  const request = typeof body.request === "string" ? body.request.trim() : "";
  if (request === "" || request.length > WRITER_REQUEST_CHARS) throw new Error(`a request is 1 to ${WRITER_REQUEST_CHARS} characters`);
  if (body.agent !== undefined) return agentWriterRequest(board, body, request);
  const mode = requestMode(body, settings);
  const form = writerForm(body, settings);
  const placement = writerPlacement(body, form);
  return queuedWriterRequest({ board, body, request, mode, form, placement });
}

/**
 * The new-ticket request queued as a run of the ticket writer. The model and effort are read now and stamped on the request, so a change in Settings reaches the next request, and this
 * one keeps its own, and the parent, when the form names one, is read afresh, so a ticket the tracker has none of is refused before the run is queued.
 *
 * @param parts what the request is queued with
 * @param parts.board the board the request is queued on
 * @param parts.body the request as the route was sent it
 * @param parts.request the request's text, trimmed
 * @param parts.mode the request's mode
 * @param parts.form the choices the form made
 * @param parts.placement who places the ticket
 */
async function queuedWriterRequest({ board, body, request, mode, form, placement }: Readonly<{ board: Board; body: Json; request: string; mode: "quick" | "grill"; form: Readonly<Record<string, string | undefined>>; placement: Placement }>): Promise<[number, unknown]> {
  const { deps, settings, source, store, now, wake } = board;
  const saved = readChoice(deps.choicePath);
  const queueAfter = queueAfterOf(body, saved);
  if (form.parent !== undefined && (await source.read(form.parent)) === null) throw new Error(`no ticket ${form.parent}`);
  const { model, effort } = writerChoice({ settings, saved });
  const id = `w${now().toString(36)}`;
  store.set(queueWriter(store.get(), { id, request, mode, placement, form, model, effort, ...(queueAfter === undefined ? {} : { queueAfter }) }, now()));
  wake();
  return [200, { ...writersViewOf(store.get()), id }];
}

/**
 * An agent's new-ticket request (`agent` in the body): checked against the agent filing hold, queued as a quick, auto placed request stamped with who asked, and answered as the list with the new run's `id`. A request the
 * hold stops is answered 429 with its sentence, and nothing is queued. Throws naming the field at fault.
 * @param board the board the request is queued on
 * @param body the request as the route was sent it
 * @param request the request's text, trimmed
 */
function agentWriterRequest(board: Board, body: Json, request: string): [number, unknown] {
  const { deps, settings, store, now, wake } = board;
  const agent = agentName(body.agent);
  if (body.mode !== undefined && body.mode !== "quick") throw new Error("an agent's request has mode \"quick\": a grill needs a person's terminal");
  if (body.placement !== undefined && body.placement !== "auto") throw new Error("an agent's request has placement \"auto\": placing a ticket by hand needs a person's form");
  const named = PERSON_ONLY_FIELDS.filter((field) => body[field] !== undefined);
  if (named.length > 0) throw new Error(`an agent's request names no ${named.join(", ")}: the writer places its tickets`);
  const queued = queueAgentWriterRequest({ settings, store, choice: () => readChoice(deps.choicePath), now, wake },
    { request, agent, ledger: loadLedger(settings.stateDir), trackerFull: isTrackerFull(loadSignals(settings.stateDir)) });
  return "held" in queued ? [429, { error: queued.held.text }] : [200, { ...writersViewOf(store.get()), id: queued.id }];
}

/**
 * The queue defaults a request that asked "Queue them" is stamped with (A11-420): the saved choice's `model` and `effort`, read now, so a Settings change reaches the next request and
 * this one keeps its own, and planned first. Undefined for a request that keeps its tickets in the backlog. Throws naming the allowed values for any other `after`.
 */
function queueAfterOf(body: Json, saved: SavedChoice): QueueAfter | undefined {
  const after = body.after === undefined ? "backlog" : body.after;
  if (!(AFTER_WRITING as readonly unknown[]).includes(after)) throw new Error(`after must be ${AFTER_WRITING.map((value) => `"${value}"`).join(" or ")}, not ${JSON.stringify(after)}`);
  return after === "queue" ? { model: saved.model, effort: saved.effort, plan: true } : undefined;
}

/** The POST routes that queue tickets, save the choice and settings, change the queue's pause and cap, and mint the terminal's pairing code. */
async function postRoute(board: Board, method: string, path: string, body: Json): Promise<[number, unknown] | undefined> {
  if (method !== "POST") return undefined;
  if (path === "/api/terminal-pair") return terminalPairRoute(board);
  if (path === "/api/terminal-run") return [200, await terminalRunFor(board, body)];
  if (path === "/api/queue") return queueRoute(board, body);
  if (path === "/api/queue-children") return queueChildrenRoute(board, body);
  if (path === "/api/choice") return choiceRoute(board, body);
  if (path === "/api/publish") return publishRoute(board, body);
  if (path === "/api/paused") return pausedRoute(board, body);
  if (path === "/api/interventions") return [200, recordFix(board, body)];
  if (path === "/api/max") return maxRoute(board, body);
  return undefined;
}
