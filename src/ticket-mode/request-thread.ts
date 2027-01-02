// @ts-check
/**
 * A read never waits on background work: this thread spawns nothing synchronously on a read. The 200 ms bound is on reads; every other request is forwarded whole and may wait while the board thread is held.
 * The one exception is the Settings read's first import of `project-config.ts` on a host with a project, whose `git rev-parse` runs once: it is not made at start, since an instance that starts no reviewer loads none of the reviewer gate's modules.
 * `request-thread-guard.test.ts` reports any synchronous spawn after `listen` as an error.
 */
import { accessSync, constants, statSync } from "node:fs";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { createServer } from "node:http";
import { delimiter, join } from "node:path";
import { isMainThread, parentPort, workerData } from "node:worker_threads";

import { loadActive, realPluginDependencies } from "../plugins/active.ts";
import type { TicketSource } from "../plugins/contracts/tracker.types.ts";
import { gateHelpers } from "../plugins/handed-to-plugins/reviewing-gate.ts";
import { defaultCatalog } from "../plugins/registry.ts";
import { sendJson } from "./board-routes/local-http.ts";
import { keepHostClonesRead } from "./host-clones/host-clones.ts";
import { startRequestHealth } from "./instance-health/health-route.ts";
import { createLoopRecorder, loopMinutesPath, timedAs } from "./instance-health/loop-minutes.ts";
import type { LoopRecorder } from "./instance-health/loop-minutes.types.ts";
import { cachedWatchdogView, watchdogPath } from "./instance-health/watchdog-record.ts";
import { hostFilePath } from "./jobserver/ticket-state-directory.ts";
import { timedApartFromTracker } from "./outside-calls/tracker-wait.ts";
import type { ProblemOptions } from "./plugin-settings/plugins.types.ts";
import { pluginsApi } from "./plugin-settings/plugins-api.ts";
import { isLive } from "./queue/queue-entries-and-outcomes.ts";
import { answerKeyed, readinessAnswer, readRoute, terminalRunFor, trackerReads } from "./read-routes.ts";
import type { Api, ReadBoard } from "./read-routes.types.ts";
import { doesPlan } from "./read-routes/page-reads.ts";
import { instanceReadiness } from "./readiness/readiness.ts";
import type { AnswerHandler, AnswerTimedOptions, BoardPort, CommandOnPath, LatestReadParts, LatestSnapshot, ListenAnnounceOptions, PageRead, PageReadNoter, ReadBoardParts, RequestListener, RouteParts, Routes, Sender, ServedPlugins, ServeSeams, SnapshotHandler, TerminalAddressParts, TerminalAddressRead } from "./request-thread.types.ts";
import { watchLateRead } from "./request-threads/late-reads.ts";
import { reviewerStateOf } from "./reviewer-port/concern-states.ts";
import { onListenFailure } from "./server/start-exit.ts";
import type { TicketSettings } from "./settings/index.types.ts";
import type { Stored } from "./settings-view/secrets.types.ts";
import type { RequestThreadData } from "./thread-messages.ts";
import { applyCopies, copiesOf, LISTEN_FAILED, namedKeys, queueAfter, REQUEST_THREAD } from "./thread-messages.ts";

/**
 * What a read is given for the Claude Code plugins' contracts in place of running a program: the release read on the board thread, and the PATH read from the disk.
 *
 * @param data the thread's start data, with the release the board thread read
 */
const problemsOf = (data: RequestThreadData): ProblemOptions => ({ agentOrgVersion: () => data.agentOrgVersion, onPath: onPathOf(process.env.PATH) });

/** Whether `command` is a program on `path`, as `command -v` finds one, read from the disk, so no program is run to ask. A command with a `/` is that file. */
export function onPathOf(path = ""): CommandOnPath {
  return (command) => {
    const files = command.includes("/") ? [command] : path.split(delimiter).filter(Boolean).map((directory) => join(directory, command));
    return files.some((file) => isExecutableFile(file));
  };
}

function isExecutableFile(file: string): boolean {
  try {
    accessSync(file, constants.X_OK);
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

/**
 * Answers the instance's requests on `data.settings.port` until the thread ends, telling the board thread over `port`, and keeps each minute of this thread's loop and page reads for the doctor: this loop's
 * delay is how long a page read waits. Returns its server. `every` drives the minutes, a real interval unless a test drives them itself.
 * The Plugins section's checks run here, in child processes, and in this thread alone: the board thread starts none, so a late check is counted once.
 * A port another process holds ends the instance, since two instances must never both run a pool.
 *
 * @param data the thread's start data: the settings, the paths and the snapshot to answer from
 * @param port the board thread's port, which the requests this thread does not answer are sent over
 * @param options what a test may drive in place of a real interval, of the plugins' checks and of the tracker
 * @param options.every the interval that drives the minutes of the loop's record
 * @param options.plugins what answers the Plugins section; the plugins' own checks, which run programs, when absent
 * @param options.tracker what the tracker's reads ask; the enabled tracker plugin's source, which asks its service, when absent
 * @param options.rereadEvery the interval that reads the host file's clones again; a minute's timer when absent
 */
export async function serveRequests(data: RequestThreadData, port: BoardPort, { every, plugins = checkedPlugins(data), tracker, rereadEvery }: ServeSeams = {}): Promise<Server> {
  let latest = { snapshot: data.snapshot, receivedAt: Date.now() };
  const recorder = loopRecorderOf(data, () => latest);
  const health = startRequestHealth({ latest: () => latest, watchdog: cachedWatchdogView(watchdogPath(data.settings.stateDir)), every, onWindow: (reading) => void recorder.minute(reading) });
  const board = readBoardOf(data, { source: tracker ?? await trackerOf(data.settings), plugins, latest: () => latest.snapshot, health: health.view, terminalRead: () => port.postMessage({ kind: "terminal" }) });
  const routes = routesOf({ board, plugins, port }, ({ queueParts, ...snapshot }) => { latest = { snapshot: { ...snapshot, queue: queueAfter(latest.snapshot.queue, { queue: snapshot.queue, queueParts }) }, receivedAt: Date.now() }; });
  const server = serverOf(data, routes, recorder);
  listenAndAnnounce({ server, boardPort: port, portNumber: data.settings.port, listening: health.listening });
  server.on("close", keepHostClonesRead({ hostFile: data.paths.hostPath, settings: data.settings }, rereadEvery));
  return server;
}

/** The Plugins section over the plugins `data`'s host file names, its first checks started now. */
function checkedPlugins(data: RequestThreadData): ServedPlugins {
  return pluginsApi({ hostPath: data.paths.hostPath ?? hostFilePath(), settings: data.settings, seam: { version: data.toolVersion, claude: problemsOf(data) }, warm: true });
}

function loopRecorderOf(data: RequestThreadData, latest: LatestSnapshot): LoopRecorder {
  return createLoopRecorder({
    path: loopMinutesPath(data.settings.stateDir),
    live: () => latest().snapshot.queue.entries.filter(isLive).length,
    boardHourP99Ms: () => latest().snapshot.figures?.loop.lastHour.p99Ms ?? null,
  });
}

function serverOf(data: RequestThreadData, routes: Routes, recorder: LoopRecorder): Server {
  const server = createServer(answerEach({ port: data.settings.port, key: data.key, routes, recorder }));
  onListenFailure(server, (error) => {
    process.stderr.write(`ticket:serve: the request thread cannot listen on 127.0.0.1:${data.settings.port}: ${error.message}\n`);
    process.exit(LISTEN_FAILED);
  });
  return server;
}

/**
 * The request listener of this thread: it answers each request, and says why and answers a 500 when answering fails.
 * @param options the instance's port and key, its route table and the loop recorder
 */
function answerEach(options: AnswerTimedOptions): RequestListener {
  return async (request, response) => {
    try {
      await answerTimed(request, response, options);
    } catch (error) {
      answerFailed(request, response, error);
    }
  };
}

function answerFailed(request: IncomingMessage, response: ServerResponse, error: unknown): void {
  process.stderr.write(`ticket:serve: ${request.method} ${request.url?.split("?", 1)[0]}: ${String((error as Error)?.message ?? error)}\n`);
  if (response.headersSent) response.destroy();
  else sendJson(response, 500, { value: { error: "the instance failed to answer" } });
}

function listenAndAnnounce({ server, boardPort, portNumber, listening }: ListenAnnounceOptions): void {
  server.listen(portNumber, "127.0.0.1", () => {
    listening();
    boardPort.postMessage({ kind: "listening", port: portNumber });
  });
}

/**
 * Answers one `request` with `response`, letting in the callers of `port` that hold `key`, by `routes`, and hands `recorder` how long it took when it was a page read, a GET, a refusal of the route's own included:
 * one this thread answered itself apart from one it forwarded, which waits on the board thread and which the doctor's 200 ms bound does not cover. `/api/health` is polled by the status line and the watchdog and is
 * no page's read. A read this thread answered is handed over with the time the board itself spent on it, apart from its wait on the tracker (HEY-402).
 */
async function answerTimed(request: IncomingMessage, response: ServerResponse,
  { port, key, routes, recorder }: AnswerTimedOptions): Promise<void> {
  let pageRead: PageRead | undefined;
  const since = performance.now();
  const api = notingPageRead(routes, (read) => {
    if (read.by === "forwarded") watchLateRead(response, { name: read.name, since });
    pageRead = read;
  });
  const { ms, ownMs } = await timedApartFromTracker(() => answerKeyed(request, response, { port, key, api }));
  if (pageRead?.by === "read") recorder.read(pageRead.name, ms, ownMs);
  if (pageRead?.by === "forwarded") recorder.forwarded(pageRead.name, ms);
}

/**
 * The thread's route table over `routes`, for one request: it tells `noted` of a page read, as this thread's own and then as forwarded when the request turns out to be the board thread's. It notes before it asks,
 * since a route that throws is answered with a 400 and is a page read too, often a slow one.
 */
function notingPageRead(routes: Routes, noted: PageReadNoter): Api {
  return async (...call) => {
    const [method, path, { query = new URLSearchParams() }] = call;
    const isPageRead = method === "GET" && path !== "/api/health";
    const name = timedAs(path, query);
    if (isPageRead) noted({ name, by: "read" });
    const local = await routes.local(...call);
    if (local !== undefined) return local;
    if (isPageRead) noted({ name, by: "forwarded" });
    return routes.forward(...call);
  };
}

/**
 * The routes of this thread over the `board` of `parts`, the forwarded ones sent over its `port`. `onSnapshot` is told each snapshot the board thread posts, which has no queue when that did not change.
 * Ending this thread runs its exit handler, which kills the checks it started (`check-child.ts`); the main thread ending the process would not.
 * The board thread writes the plugins' changes and runs no check of them: this thread's `plugins` do (`forwardedCall`).
 */
function routesOf({ board, plugins, port }: RouteParts, onSnapshot: SnapshotHandler): Routes {
  const send = sendOver(board, port, onSnapshot);
  return {
    local: (...call) => localRoute(board, ...call),
    forward: (...call) => forwardedCall(plugins, send, call),
  };
}

function sendOver(board: ReadBoard, port: BoardPort, onSnapshot: SnapshotHandler): Sender {
  const waiting = answersWaitingOn(board, port, onSnapshot);
  let calls = 0;
  return (method, path, { body, query = new URLSearchParams() }) => new Promise<[number, unknown]>((done) => {
    calls += 1;
    waiting.set(calls, done);
    port.postMessage({ kind: "call", id: calls, method, path, body, query: query.toString(), known: copiesOf(board.known, namedKeys(body, board.known)) });
  });
}

function answersWaitingOn(board: ReadBoard, port: BoardPort, onSnapshot: SnapshotHandler): Map<number, AnswerHandler> {
  const waiting = new Map<number, AnswerHandler>();
  port.on("message", (message) => {
    if (message.kind === "snapshot") return onSnapshot(message.snapshot);
    if (message.kind === "stop") process.exit(0);
    applyCopies(board.known, message.known);
    waiting.get(message.id)?.([message.status, message.value]);
    waiting.delete(message.id);
  });
  return waiting;
}

/**
 * The board thread's answer to `call`, completed by the plugins' checks. An action, refused or not, changes what they find (a listener that did not start is refused after the save), so fresh ones are asked for.
 * A stored secret's answer waits for its check, and carries it.
 *
 * @param plugins this thread's Plugins section
 * @param send sends the request to the board thread
 * @param call the request: its method, its path, and its body and query string
 */
async function forwardedCall(plugins: ServedPlugins, send: Sender, call: Parameters<Api>): Promise<[number, unknown]> {
  const [method, path, { body }] = call;
  const answer = await send(...call);
  if (method !== "POST") return answer;
  if (path === "/api/plugins/action") void plugins.read({ check: true }).catch(() => undefined);
  if (path !== "/api/plugins/secret" || answer[0] !== 200) return answer;
  return [200, { ...(answer[1] as Stored), ...(await plugins.secretChecks(body)) }];
}

/**
 * The requests this thread answers itself: the GET routes of `read-routes.ts` and `POST /api/terminal-run`, which reads only the queue and the terminal address. `undefined` for the rest.
 *
 * @param board the board the requests are answered from
 * @param call the request: its method, its path, and its body and query string
 */
export async function localRoute(board: ReadBoard, ...call: Parameters<Api>): Promise<[number, unknown] | undefined> {
  const [method, path, { body, query = new URLSearchParams() }] = call;
  if (method === "POST" && path === "/api/terminal-run") return [200, await terminalRunFor(board, body)];
  const readiness = readinessAnswer(board, { method, path, body });
  if (readiness !== undefined) return readiness;
  return method === "GET" ? readRoute(board, { method, path, query }) : undefined;
}

/**
 * The reads' board over the latest snapshot: the queue, the pool's readings, the update and the terminal address are the board thread's as it last posted them, and the tickets, the
 * tracker's other reads, the Plugins section and the health are this thread's own.
 * The scores are made here, from this thread's copies of the page's tickets, and the model runs under `execFile`, so neither thread is held.
 *
 * @param data the thread's start data
 * @param parts the tracker, the plugins, the latest snapshot and the health, and `terminalRead`, which asks the board thread to work the terminal address out again
 */
export function readBoardOf(data: RequestThreadData, parts: ReadBoardParts): ReadBoard {
  const { settings } = data;
  const { source } = parts;
  return {
    settings, source, plugins: parts.plugins, problems: problemsOf(data), health: parts.health, paths: data.paths,
    ...latestReadsOf(data, parts),
    ...trackerReads(source, settings),
  };
}

function latestReadsOf(data: RequestThreadData, parts: LatestReadParts): Pick<ReadBoard, "store" | "pool" | "known" | "readiness" | "claimant" | "plans" | "update" | "terminalAddress"> {
  return {
    store: { get: () => parts.latest().queue },
    pool: { held: () => parts.latest().held, pullReviews: () => parts.latest().pullReviews, claimWarning: () => parts.latest().claimWarning, hostAlerts: () => parts.latest().hostAlerts, reviewerState: () => parts.latest().reviewerState ?? reviewerStateOf(data.settings, null) },
    known: { tickets: new Map(), claims: new Map() },
    readiness: instanceReadiness(data.settings.stateDir),
    claimant: () => data.claimant,
    plans: doesPlan(data.settings, parts.source),
    update: () => parts.latest().update,
    terminalAddress: terminalAddressOf(parts),
  };
}

function terminalAddressOf(parts: TerminalAddressParts): TerminalAddressRead {
  return async () => {
    parts.terminalRead();
    return parts.latest().terminal;
  };
}

/**
 * The enabled tracker plugin's source, activated in this thread alone: the other plugins stay the board thread's.
 *
 * @param settings the instance's ticket settings
 */
async function trackerOf(settings: TicketSettings): Promise<TicketSource> {
  const dependencies = realPluginDependencies({ reviewing: gateHelpers(), env: process.env, stateDir: settings.stateDir, pick: settings.pick, clones: settings.clones });
  const active = await loadActive(settings.providers, defaultCatalog(), { deps: dependencies, blocks: ["tracker"] });
  return active.tracker();
}

if (!isMainThread && parentPort !== null && (workerData as Partial<RequestThreadData> | null)?.role === REQUEST_THREAD) {
  try {
    await serveRequests(workerData as RequestThreadData, parentPort);
  } catch (error) {
    process.stderr.write(`ticket:serve: the request thread could not start: ${String((error as Error)?.message ?? error)}\n`);
    process.exit(1);
  }
}
