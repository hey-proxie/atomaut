// @ts-check
/**
 * A read never waits on background work: this thread spawns nothing synchronously on a read. The 200 ms bound is on reads; every other request is forwarded whole and may wait while the board thread is held.
 * The one exception is the Settings read's first import of `project-config.ts` on a host with a project, whose `git rev-parse` runs once: it is not made at start, since an instance that starts no reviewer loads none of the reviewer gate's modules.
 * `request-thread-guard.test.ts` reports any synchronous spawn after `listen` as an error.
 */
import { accessSync, constants, statSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { delimiter, join } from "node:path";
import { isMainThread, parentPort, workerData } from "node:worker_threads";
import { loadActive, realPluginDeps } from "../plugins/active.ts";
import { defaultCatalog } from "../plugins/registry.ts";
import { reviewerStateOf } from "./reviewer-port/concern-states.ts";
import { startRequestHealth, type RequestHealthDeps } from "./health-route.ts";
import { createLoopRecorder, loopMinutesPath, timedAs, type LoopRecorder } from "./instance-health/loop-minutes.ts";
import { isLive } from "./queue/queue-entries-and-outcomes.ts";
import { cachedWatchdogView, watchdogPath } from "./instance-health/watchdog-record.ts";
import { sendJson } from "./board-routes/local-http.ts";
import { timedApartFromTracker } from "./outside-calls/tracker-wait.ts";
import { pluginsApi } from "./plugin-settings/plugins-api.ts";
import type { ProblemOptions } from "./plugin-settings/plugins.ts";
import { type Api, answerKeyed, plansOf, type ReadBoard, readinessAnswer, readRoute, terminalRunFor, trackerReads } from "./read-routes.ts";
import { instanceReadiness } from "./readiness/readiness.ts";
import { hostFilePath, type TicketSettings } from "./settings/settings.ts";
import type { TicketSource } from "./ticket-source/source.ts";
import { onListenFailure } from "./server/start-exit.ts";
import { applyCopies, type BoardSnapshot, copiesOf, LISTEN_FAILED, namedKeys, REQUEST_THREAD, type RequestThreadData, type SnapshotPost, type ToBoard, type ToRequests } from "./thread-messages.ts";
import { gateHelpers } from "../plugins/reviewing-gate.ts";

/** The board thread as this thread reaches it: `parentPort`, or a test's stand-in. */
export type BoardPort = Readonly<{ postMessage: (message: ToBoard) => void; on: (event: "message", listener: (message: ToRequests) => void) => unknown }>;

/**
 * What a read is given for the Claude Code plugins' contracts in place of running a program: the release read on the board thread, and the PATH read from the disk.
 *
 * @param data the thread's start data, with the release the board thread read
 */
const problemsOf = (data: RequestThreadData): ProblemOptions => ({ agentOrgVersion: () => data.agentOrgVersion, onPath: onPathOf(process.env.PATH) });

/** Whether `command` is a program on `path`, as `command -v` finds one, read from the disk, so no program is run to ask. A command with a `/` is that file. */
export function onPathOf(path: string | undefined): (command: string) => boolean {
  return (command) => {
    const files = command.includes("/") ? [command] : (path ?? "").split(delimiter).filter(Boolean).map((dir) => join(dir, command));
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

type ServeSeams = Pick<RequestHealthDeps, "every"> & Readonly<{ plugins?: ReadBoard["plugins"] }>;

/**
 * Answers the instance's requests on `data.settings.port` until the thread ends, telling the board thread over `port`, and keeps each minute of this thread's loop and page reads for the doctor: this loop's
 * delay is how long a page read waits. Returns its server. `every` drives the minutes, a real interval unless a test drives them itself.
 * The Plugins section's checks run here, in child processes, as they ran on the instance's one thread: the board thread starts none.
 * A port another process holds ends the instance, since two instances must never both run a pool.
 *
 * @param data the thread's start data: the settings, the paths and the snapshot to answer from
 * @param port the board thread's port, which the requests this thread does not answer are sent over
 * @param options what a test may drive in place of a real interval and of the plugins' checks
 * @param options.every the interval that drives the minutes of the loop's record
 * @param options.plugins what answers the Plugins section; the plugins' own checks, which run programs, when absent
 */
export async function serveRequests(data: RequestThreadData, port: BoardPort, { every, plugins = checkedPlugins(data) }: ServeSeams = {}): Promise<Server> {
  let latest = { snapshot: data.snapshot, receivedAt: Date.now() };
  const recorder = loopRecorderOf(data, () => latest);
  const health = startRequestHealth({ latest: () => latest, watchdog: cachedWatchdogView(watchdogPath(data.settings.stateDir)), every, onWindow: (reading) => void recorder.minute(reading) });
  const board = readBoardOf(data, { source: await trackerOf(data.settings), plugins, latest: () => latest.snapshot, health: health.view, terminalRead: () => port.postMessage({ kind: "terminal" }) });
  const routes = routesOf(board, port, (snapshot) => { latest = { snapshot: { ...snapshot, queue: snapshot.queue ?? latest.snapshot.queue }, receivedAt: Date.now() }; });
  const server = serverOf(data, routes, recorder);
  listenAndAnnounce({ server, boardPort: port, portNumber: data.settings.port, listening: health.listening });
  return server;
}

/** The Plugins section over the plugins `data`'s host file names, its first checks started now. */
function checkedPlugins(data: RequestThreadData): ReadBoard["plugins"] {
  return pluginsApi({ hostPath: data.paths.hostPath ?? hostFilePath(), settings: data.settings, seam: { version: data.toolVersion, claude: problemsOf(data) }, warm: true });
}

function loopRecorderOf(data: RequestThreadData, latest: () => { snapshot: BoardSnapshot }): LoopRecorder {
  return createLoopRecorder({
    path: loopMinutesPath(data.settings.stateDir),
    live: () => latest().snapshot.queue.entries.filter(isLive).length,
    boardHourP99Ms: () => latest().snapshot.figures?.loop.lastHour.p99Ms ?? null,
  });
}

function serverOf(data: RequestThreadData, routes: Routes, recorder: LoopRecorder): Server {
  const server = createServer((request, response) => {
    answerTimed(request, response, { port: data.settings.port, key: data.key, routes, recorder }).catch((err: unknown) => answerFailed(request, response, err));
  });
  onListenFailure(server, (err) => {
    process.stderr.write(`ticket:serve: the request thread cannot listen on 127.0.0.1:${data.settings.port}: ${err.message}\n`);
    process.exit(LISTEN_FAILED);
  });
  return server;
}

function answerFailed(request: IncomingMessage, response: ServerResponse, err: unknown): void {
  process.stderr.write(`ticket:serve: ${request.method} ${request.url?.split("?")[0]}: ${String((err as Error)?.message ?? err)}\n`);
  if (response.headersSent) response.destroy();
  else sendJson(response, 500, { value: { error: "the instance failed to answer" } });
}

function listenAndAnnounce({ server, boardPort, portNumber, listening }: { server: Server; boardPort: BoardPort; portNumber: number; listening: () => void }): void {
  server.listen(portNumber, "127.0.0.1", () => {
    listening();
    boardPort.postMessage({ kind: "listening", port: portNumber });
  });
}

/** The route table of this thread in two parts: its own routes, which answer `undefined` for a request that is not theirs, and the board thread's, which every other request is forwarded to. */
type Routes = Readonly<{ local: (...call: Parameters<Api>) => Promise<[number, unknown] | undefined>; forward: Api }>;

type Sender = (...call: Parameters<Api>) => Promise<[number, unknown]>;

/** A page read under way: the name it is timed under, and which of the recorder's two counts it goes in. */
type PageRead = Readonly<{ name: string; by: "read" | "forwarded" }>;

/**
 * Answers one `request` with `response`, letting in the callers of `port` that hold `key`, by `routes`, and hands `recorder` how long it took when it was a page read, a GET, a refusal of the route's own included:
 * one this thread answered itself apart from one it forwarded, which waits on the board thread and which the doctor's 200 ms bound does not cover. `/api/health` is polled by the status line and the watchdog and is
 * no page's read. A read this thread answered is handed over with the time the board itself spent on it, apart from its wait on the tracker (HEY-402).
 */
async function answerTimed(request: IncomingMessage, response: ServerResponse,
  { port, key, routes, recorder }: Readonly<{ port: number; key: string; routes: Routes; recorder: LoopRecorder }>): Promise<void> {
  let pageRead: PageRead | undefined;
  const api = notingPageRead(routes, (read) => { pageRead = read; });
  const { ms, ownMs } = await timedApartFromTracker(() => answerKeyed(request, response, { port, key, api }));
  if (pageRead?.by === "read") recorder.read(pageRead.name, ms, ownMs);
  if (pageRead?.by === "forwarded") recorder.forwarded(pageRead.name, ms);
}

/**
 * The thread's route table over `routes`, for one request: it tells `noted` of a page read, as this thread's own and then as forwarded when the request turns out to be the board thread's. It notes before it asks,
 * since a route that throws is answered with a 400 and is a page read too, often a slow one.
 */
function notingPageRead(routes: Routes, noted: (read: PageRead) => void): Api {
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
 * The routes of this thread over `board`, the forwarded ones sent over `port`. `onSnapshot` is told each snapshot the board thread posts, which has no queue when that did not change.
 * Ending this thread runs its exit handler, which kills the checks it started (`check-child.ts`); the main thread ending the process would not.
 * A plugin action the board thread took changes what the checks find, and the Plugins section is read here: its checks are asked for again, as the action asked on one thread.
 */
function routesOf(board: ReadBoard, port: BoardPort, onSnapshot: (snapshot: SnapshotPost) => void): Routes {
  const send = sendOver(board, port, onSnapshot);
  return {
    local: (...call) => localRoute(board, ...call),
    forward: (...call) => forwardedCall(board, send, call),
  };
}

function sendOver(board: ReadBoard, port: BoardPort, onSnapshot: (snapshot: SnapshotPost) => void): Sender {
  const waiting = answersWaitingOn(board, port, onSnapshot);
  let calls = 0;
  return (method, path, { body, query = new URLSearchParams() }) => new Promise<[number, unknown]>((done) => {
    calls += 1;
    waiting.set(calls, done);
    port.postMessage({ kind: "call", id: calls, method, path, body, query: query.toString(), known: copiesOf(board.known, namedKeys(body, board.known)) });
  });
}

function answersWaitingOn(board: ReadBoard, port: BoardPort, onSnapshot: (snapshot: SnapshotPost) => void): Map<number, (answer: [number, unknown]) => void> {
  const waiting = new Map<number, (answer: [number, unknown]) => void>();
  port.on("message", (message) => {
    if (message.kind === "snapshot") return onSnapshot(message.snapshot);
    if (message.kind === "stop") process.exit(0);
    applyCopies(board.known, message.known);
    waiting.get(message.id)?.([message.status, message.value]);
    waiting.delete(message.id);
  });
  return waiting;
}

async function forwardedCall(board: ReadBoard, send: Sender, call: Parameters<Api>): Promise<[number, unknown]> {
  const [method, path] = call;
  const answer = await send(...call);
  if (method === "POST" && path === "/api/plugins/action" && answer[0] === 200) void board.plugins.read({ check: true }).catch(() => undefined);
  return answer;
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
export function readBoardOf(data: RequestThreadData, parts: Readonly<{ source: TicketSource; plugins: ReadBoard["plugins"]; latest: () => BoardSnapshot; health: () => unknown;
  terminalRead: () => void; }>): ReadBoard {
  const { settings } = data;
  const { source } = parts;
  return {
    settings, source, plugins: parts.plugins, problems: problemsOf(data), health: parts.health, paths: data.paths,
    ...latestReadsOf(data, parts),
    ...trackerReads(source, settings),
  };
}

function latestReadsOf(data: RequestThreadData, parts: { source: TicketSource; latest: () => BoardSnapshot; terminalRead: () => void }): Pick<ReadBoard, "store" | "pool" | "known" | "readiness" | "claimant" | "plans" | "update" | "terminalAddress"> {
  return {
    store: { get: () => parts.latest().queue },
    pool: { held: () => parts.latest().held, pullReviews: () => parts.latest().pullReviews, claimWarning: () => parts.latest().claimWarning, hostAlerts: () => parts.latest().hostAlerts, reviewerState: () => parts.latest().reviewerState ?? reviewerStateOf(data.settings, null) },
    known: { tickets: new Map(), claims: new Map() },
    readiness: instanceReadiness(data.settings.stateDir),
    claimant: () => data.claimant,
    plans: plansOf(data.settings, parts.source),
    update: () => parts.latest().update,
    terminalAddress: terminalAddressOf(parts),
  };
}

function terminalAddressOf(parts: { latest: () => BoardSnapshot; terminalRead: () => void }): () => Promise<BoardSnapshot["terminal"]> {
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
  const deps = realPluginDeps({ reviewing: gateHelpers(), env: process.env, stateDir: settings.stateDir, pick: settings.pick, clones: settings.clones });
  return (await loadActive(settings.providers, defaultCatalog(), { deps, blocks: ["tracker"] })).tracker();
}

if (!isMainThread && parentPort !== null && (workerData as Partial<RequestThreadData> | null)?.role === REQUEST_THREAD) {
  serveRequests(workerData as RequestThreadData, parentPort).catch((err: unknown) => {
    process.stderr.write(`ticket:serve: the request thread could not start: ${String((err as Error)?.message ?? err)}\n`);
    process.exit(1);
  });
}
