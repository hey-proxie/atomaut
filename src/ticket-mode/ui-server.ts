#!/usr/bin/env node
// @ts-check
/**
 * command: ticket:ui -- ticket mode's board (Atomaut) on 127.0.0.1, showing each instance its connections file names: this machine's, and others'
 *
 * THE PAGE'S SERVICE HOLDS NO QUEUE. It serves the page and passes a paired browser's `/c/<connection>/api/...` calls on to that connection's
 * instance with the instance's key (`connections.ts`, `remote-proxy.ts`). Each instance keeps its own queue, workers and limit. The page never
 * talks to an instance itself.
 *
 * IT IS REACHABLE FROM THIS MACHINE ONLY, AND ONLY BY WHAT HAS PAIRED. It binds 127.0.0.1, and nothing secret goes in a URL. A browser is
 * shown a pairing page, where a one-time code that `ticket:pair` prints (`pairing.ts`) gets it a session of its own as an HttpOnly cookie that
 * lasts a year (`browser-sessions.ts`). `ticket:pair` asks for the code with this machine's board key. A request carrying the key is passed on
 * to no instance, but the key can pair a browser, which reaches every connection: whoever holds it is trusted as the person is. A `Host` that is
 * not this server's is refused, and a write from another origin is refused.
 *
 * A WORKER LINK IS A REDIRECT FOR A PAIRED BROWSER (A11-93). `/c/<connection>/terminal?link=` asks the connection's instance for a terminal
 * pairing code, and answers with the link carrying it, so the person never types a second code. The link is taken only when it is that
 * connection's own terminal address (`sameTerminal`), so the redirect cannot carry a code to another site. A failed mint sends the plain link.
 * A LINK WHOSE RUN HAS ENDED says so instead (A11-129): herdr web ui's page spins for a terminal that is gone, so the board answers a page of its own,
 * with a link to the run, and no code is minted. A failed lookup of the run redirects as it always has.
 *
 * THE BUILT UI IS SERVED AT `/` (A11-202, after A11-190 served it under `/next`). Every `GET` or `HEAD` that is not an instance call is answered from the build, so `/`, `/tickets`, `/runs/<key>` and the files
 * under `/_astro/` are its. An unpaired browser's `GET` of a page gets the pairing page. The page reaches an instance through `/api/connections` and `/c/<connection>/api/...`, so nothing of the remote
 * proxy changes. Where the build is looked for, and which file a path maps to, is `ui-build.ts`. An address from the days of `/next` is redirected to the same address without it.
 *
 * NO BUILD IS NEVER THE ERROR PAGE IN AN INSTALL (A11-284). A release install whose build is not found answers `updatingPage` (a 503 that reloads itself) and the build's own page loads when it arrives;
 * only a checkout and the main channel, which no release gives a build, answer `missingBuildPage`.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { constants } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { refuseUnknownFlags } from "../lib/cli-flags.ts";
import { boardKey, boardKeyPath } from "./remote-access/board-key.ts";
import { browserSessions, browserSessionsPath, SESSION_SECONDS } from "./remote-access/browser-sessions.ts";
import { createConnections, readConnections } from "./remote-access/connections.ts";
import { activatePlugins, realPluginDependencies } from "../plugins/active.ts";
import type { Exposure } from "../plugins/contracts/exposure.types.ts";
import { defaultCatalog } from "../plugins/registry.ts";
import { readJson, refusal, sendJson, isSameSecret } from "./board-routes/local-http.ts";
import { createPairing, PAIR_MINUTES } from "./remote-access/pairing.ts";
import { createLastKnown, lastKnownDirectory } from "./remote-access/last-known.ts";
import { readTicketSettings } from "./settings/settings.ts";
import { refuseOnListenFailure, startExitCode } from "./server/start-exit.ts";
import { isAssetPath, movedFromNext, servedCandidates } from "./ui-server/ui-build.ts";
import { startLoopMonitor } from "./instance-health/loop-delay.ts";
import { pageReportsPath } from "./page-reports/page-reports-file.ts";
import { pageDrawsPath } from "./page-reports/page-draws-file.ts";
import { reportRoutes } from "./board-routes/ui-server-reports.ts";
import { gateHelpers } from "../plugins/reviewing-gate.ts";
import { healBuildOf, noBuildOf, PAGE_CSP, redirect, sendBuild } from "./ui-server/build-serving.ts";
import { TOOL_ROOT } from "../install/paths.ts";
import { proxyConnection, workerLink } from "./ui-server/relay.ts";
import type { BoardLog, BoardStart, FailedRequest, PairBody, UiDependencies } from "./ui-server.types.ts";
import type { Json, Served } from "./board-routes/local-http.types.ts";
import type { ConnectionsRead } from "./remote-access/connections.types.ts";
import type { BrowserSessions } from "./remote-access/browser-sessions.types.ts";
import type { Exchange } from "./ui-server/relay.types.ts";
export { endedPage, missingBuildPage, updatingPage } from "./ui-server/pages.ts";
export { isEnded, sameTerminal } from "./ui-server/terminal-link.ts";
export { healBuildOf, noBuildOf } from "./ui-server/build-serving.ts";


const log: BoardLog = (line) => process.stderr.write(`ticket:ui: ${line}\n`);

const HERE = dirname(fileURLToPath(import.meta.url));
/** What a browser that has not paired is shown, in place of the board. */
const PAIR_PAGE = join(HERE, "pair.html");
const COOKIE = "ticket_session";
/** The most a pairing request may send. It is read before the request is known to be anyone's, so it is kept small. */
const PAIR_BODY_BYTES = 1024;
/** A call to a connection's instance: `/c/<connection>/api/...`. */
const CONNECTION_PATH = /^\/c\/([A-Za-z0-9_-]+)(\/api\/.*)$/;
/** A paired browser's follow of a worker link: `/c/<connection>/terminal?link=<the plain link>`. */
const TERMINAL_LINK = /^\/c\/([A-Za-z0-9_-]+)\/terminal$/;


/**
 * Whether `path` is an instance call (`/api/...`) or a call to a connection's instance (`/c/...`): the paths that are never a page of the build, whatever follows them.
 * @param path the request's path
 */
const isCallPath = (path: string): boolean => path.startsWith("/api/") || path.startsWith("/c/");

/**
 * Whether `path` is a page of the built UI, which a browser opens: not an instance call and not an asset. An unpaired browser is shown the pairing page for it, and a script or image gets the 401.
 * @param path the request's path
 */
const isPagePath = (path: string): boolean => !isCallPath(path) && !isAssetPath(path);

/** What `/api/connections` answers: each connection's name and how it is reached, and why the connections file was refused, or null. The UI's client names this type. */
export type ConnectionsView = ReturnType<typeof connectionsView>;

/**
 * Starts the board. The page is served by the enabled exposure plugin (`plugins/local`, unless the host file names another); it builds that and nothing else, so it reads no tracker key.
 * Every tunnel this service opened ends with it.
 */
async function serve(): Promise<void> {
  refuseUnknownFlags(["--no-open"], { entry: import.meta.url, command: "atomaut ticket:ui" });
  const loop = startLoopMonitor();
  const settings = readTicketSettings();
  const active = await activatePlugins(settings.providers, defaultCatalog(), { deps: realPluginDependencies({ reviewing: gateHelpers(), env: process.env, stateDir: settings.stateDir, pick: settings.pick, clones: settings.clones }), blocks: ["exposure"] });
  const board = openBoard({ settings, loop, active, log });
  process.on("exit", () => board.connections.close());
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, () => process.exit(128 + constants.signals[signal]));
  listenBoard(board, { settings, loop, active, log });
}


/**
 * Opens the board's connections and its request handler, from the settings and the connections file. A migration or a refusal of that file is logged.
 * @param start what the board starts with
 */
function openBoard(start: BoardStart) {
  const keyPath = boardKeyPath(start.settings.stateDir);
  const read = readConnections();
  logReadNotes(start.log, read);
  const connections = createConnections(read.connections, { local: { port: start.settings.port, keyPath } });
  const pairing = createPairing();
  const ui = createUi({ port: start.settings.uiPort, key: boardKey(keyPath), sessions: browserSessions(browserSessionsPath(start.settings.stateDir)), pairing, read, connections, lastKnown: createLastKnown(lastKnownDirectory(start.settings.stateDir)), exposure: start.active.exposure(), loop: start.loop.read, pageReports: pageReportsPath(start.settings.stateDir), pageDraws: pageDrawsPath(start.settings.stateDir) });
  return { connections, pairing, read, ui };
}

/**
 * Logs what the connections file migrated or refused.
 * @param log the board's log
 * @param read what the connections file read as
 */
function logReadNotes(log: BoardLog, read: ConnectionsRead): void {
  if (read.migrated !== null) log(read.migrated);
  if (read.refusal !== null) log(read.refusal);
}

/**
 * Listens on the board's port and answers each request through the board. One request's failure ends that request, never the service.
 * @param board the board the requests are answered by
 * @param start what the board starts with
 */
function listenBoard(board: ReturnType<typeof openBoard>, start: BoardStart): void {
  const server = createServer(async (request, response) => {
    try {
      await board.ui.handle(request, response);
    } catch (error) {
      failRequest({ log: start.log, request, response, err: error });
    }
  });
  refuseOnListenFailure(server, start.settings.uiPort, start.log);
  server.listen(start.settings.uiPort, "127.0.0.1", () => announceBoard(board, start));
}

/**
 * Logs one request's failure, and ends that request with a 500 unless its answer has begun.
 * @param failure the failed request: the log, the request and its response, and the error
 */
function failRequest(failure: FailedRequest): void {
  failure.log(`${failure.request.method} ${failure.request.url?.split("?", 1)[0]}: ${String((failure.err as Error)?.message ?? failure.err)}`);
  if (failure.response.headersSent) failure.response.destroy();
  else sendJson(failure.response, 500, { value: { error: "the board failed to answer" } });
}

/**
 * Says where the board is and how to pair a browser with it, and opens it on a Mac unless `--no-open`. A code is printed only to a person's terminal:
 * run detached, the output goes to a log, which a code has no reason to sit in.
 * @param board the board that is listening
 * @param start what the board starts with
 */
function announceBoard(board: ReturnType<typeof openBoard>, start: BoardStart): void {
  const url = `http://127.0.0.1:${start.settings.uiPort}/`;
  const pair = process.stdout.isTTY
    ? `pair a browser with code ${board.pairing.mint()} (once, within ${PAIR_MINUTES} minutes), or run atomaut ticket:pair for a new one`
    : "pair a browser: run atomaut ticket:pair, and type the code it prints";
  process.stdout.write(`ticket mode board: ${url}\n  ${pair}\n  instances: ${board.read.connections.map(({ name, kind }) => `${name} (${kind})`).join(", ")}\n`);
  if (!process.argv.includes("--no-open") && process.platform === "darwin") execFileSync("open", [url]);
}

/** The state the board's request handlers share: its dependencies, and what they are built from. */
type BoardContext = ReturnType<typeof boardContext>;

/** The request handler, with every dependency named, so a test drives it without a socket.
 * @param dependencies every dependency the board is given
 */
export function createUi(dependencies: UiDependencies) {
  const context = boardContext(dependencies);
  return { handle: (request: IncomingMessage, response: ServerResponse) => handleRequest(context, request, response) };
}

/**
 * The state of the board's request handlers, read from the dependencies. Each dependency that has a default is given its default here.
 * @param dependencies every dependency the board is given
 */
function boardContext(dependencies: UiDependencies) {
  const { port, key, sessions, read, connections } = dependencies;
  const pairing = dependencies.pairing ?? createPairing();
  const heal = dependencies.healBuild ?? (dependencies.uiBuilds === undefined ? healBuildOf(TOOL_ROOT) : undefined);
  const reports = reportRoutes(dependencies);
  return { deps: dependencies, port, key, sessions, read, connections, forward: dependencies.forward, lastKnown: dependencies.lastKnown, pairing, heal, reports };
}

/**
 * Answers one request: a request that is refused by its `Host` or `Origin` is answered 403, a request that has not paired goes to the pairing page, and a paired one to its routes.
 * @param context the board's state
 * @param request the request as it came in from the socket
 * @param response the response the route answers with
 */
async function handleRequest(context: BoardContext, request: IncomingMessage, response: ServerResponse): Promise<void> {
  const refused = refusal(request, context.port, await servedFor(context.deps.exposure, request, context.port));
  if (refused !== null) return sendJson(response, 403, { value: { error: refused } });
  const url = new URL(request.url ?? "/", `http://127.0.0.1:${context.port}`);
  const by = pairedBy(request, context.key, context.sessions);
  if (by === null) return pairBrowser(context, { request, response }, url.pathname);
  const exchange = { request, response, by };
  if (await pairedFirst(context, exchange)) return;
  await pairedLast(context, exchange);
}

/**
 * What a paired request is answered with before the instance calls and the build's pages: the Pair page load, the pairing code, a report, and a worker link. Says whether it answered.
 * A browser that is already paired can still be shown the pairing page: a browser that leaves the session cookie off a page load but sends it with the page's own request (iPad Chrome did).
 * Its Pair is answered as paired, spending no code, so the page reloads itself onto the board. A code pairs a new browser, so only the key makes one.
 * @param context the board's state
 * @param exchange the request, its response, and what paired the browser
 */
async function pairedFirst(context: BoardContext, exchange: Exchange): Promise<boolean> {
  const url = new URL(exchange.request.url ?? "/", `http://127.0.0.1:${context.port}`);
  if (pairingAnswered(context, exchange, url.pathname) || reportAnswered(context, exchange, url.pathname)) return true;
  return workerAnswered(context, exchange, url);
}

/**
 * The pairing routes: the Pair request, and a code for a browser, which only the key may make.
 * @param context the board's state
 * @param exchange the request, its response, and what paired the browser
 * @param path the request's path
 */
function pairingAnswered(context: BoardContext, exchange: Exchange, path: string): boolean {
  const { request, response, by } = exchange;
  if (request.method !== "POST") return false;
  if (path === "/pair") return sendAnswered(response, 200, { paired: true });
  if (path !== "/api/pair-code") return false;
  if (by !== "key") return sendAnswered(response, 403, { error: "a pairing code is made with the board key: run atomaut ticket:pair" });
  return sendAnswered(response, 200, { code: context.pairing.mint(), minutes: PAIR_MINUTES });
}

/**
 * A report of an update, which a paired browser may send and the key may not.
 * @param context the board's state
 * @param exchange the request, its response, and what paired the browser
 * @param path the request's path
 */
function reportAnswered(context: BoardContext, exchange: Exchange, path: string): boolean {
  const { request, response, by } = exchange;
  const report = request.method === "POST" ? context.reports.get(path) : undefined;
  if (report === undefined) return false;
  if (by === "browser") report.keep(request, response);
  else sendJson(response, 403, { value: { error: report.keyRefusal } });
  return true;
}

/**
 * A paired browser's follow of a worker link (`/c/<connection>/terminal`), answered by `workerLink`.
 * @param context the board's state
 * @param exchange the request, its response, and what paired the browser
 * @param url the request's address
 */
async function workerAnswered(context: BoardContext, exchange: Exchange, url: URL): Promise<boolean> {
  const worker = TERMINAL_LINK.exec(url.pathname);
  if (worker === null || exchange.request.method !== "GET") return false;
  await workerLink(context, exchange, { name: worker[1], link: url.searchParams.get("link") });
  return true;
}

/**
 * What a paired request gets after the pairing routes: a connection's instance call, the connections and health answers, and the build's pages, the /next addresses moved off, and the 404 for any other path.
 * @param context the board's state
 * @param exchange the request, its response, and what paired the browser
 */
async function pairedLast(context: BoardContext, exchange: Exchange): Promise<void> {
  const url = new URL(exchange.request.url ?? "/", `http://127.0.0.1:${context.port}`);
  if ((await instanceAnswered(context, exchange, url)) || (await pageAnswered(context, exchange, url))) return;
  sendJson(exchange.response, 404, { value: { error: `no route ${exchange.request.method} ${url.pathname}` } });
}

/**
 * The connections and health answers, and a connection's instance call.
 * @param context the board's state
 * @param exchange the request, its response, and what paired the browser
 * @param url the request's address
 */
async function instanceAnswered(context: BoardContext, exchange: Exchange, url: URL): Promise<boolean> {
  const { request, response } = exchange;
  if (request.method === "GET" && url.pathname === "/api/connections") return sendAnswered(response, 200, connectionsView(context.read));
  if (request.method === "GET" && url.pathname === "/api/health" && context.deps.loop !== undefined) return sendAnswered(response, 200, { loop: { page: context.deps.loop() } });
  const call = CONNECTION_PATH.exec(url.pathname);
  if (call === null) return false;
  await proxyConnection(context, exchange, { name: call[1], path: `${call[2]}${url.search}` });
  return true;
}

/**
 * The build's pages and the /next addresses moved off: a `GET` or `HEAD` that is not an instance call.
 * @param context the board's state
 * @param exchange the request, its response, and what paired the browser
 * @param url the request's address
 */
async function pageAnswered(context: BoardContext, exchange: Exchange, url: URL): Promise<boolean> {
  const isReadsPage = exchange.request.method === "GET" || exchange.request.method === "HEAD";
  const moved = isReadsPage ? movedFromNext(url.pathname, url.search) : null;
  if (moved !== null) {
    redirect(exchange.response, moved);
    return true;
  }
  if (!isReadsPage || isCallPath(url.pathname)) return false;
  await sendBuild(exchange.response, url, { candidates: context.deps.uiBuilds ?? servedCandidates(), noBuild: context.deps.noBuild ?? noBuildOf(), heal: context.heal });
  return true;
}

/**
 * Sends a JSON answer, and says that it answered.
 * @param response the response the answer is sent in
 * @param status the status of the answer
 * @param value the value sent as JSON
 */
function sendAnswered(response: ServerResponse, status: number, value: unknown): true {
  sendJson(response, status, { value });
  return true;
}

/**
 * `GET` of the pairing page, and the pairing of a browser by a code it is given. The body of a pairing request is read before the request is known to be anyone's,
 * so it is kept small: a request that is not a pairing request at all spends none of the live code's tries.
 * @param context the board's state
 * @param exchange the request and its response
 * @param path the request's path
 */
async function pairBrowser(context: BoardContext, exchange: Pick<Exchange, "request" | "response">, path: string): Promise<void> {
  const { request, response } = exchange;
  if (request.method === "GET" && isPagePath(path)) return sendPairPage(response);
  if (path !== "/pair" || request.method !== "POST") return sendJson(response, 401, { value: { error: `this browser is not paired: open http://127.0.0.1:${context.port}/ and type the code atomaut ticket:pair prints` } });
  const read = await readPairBody(request, response);
  if (read === null) return;
  return redeemCode(context, response, read.body);
}

/**
 * The body of a pairing request, or null when it cannot be read: the 400 is sent then.
 * @param request the request as it came in from the socket
 * @param response the response a refusal is sent in
 */
async function readPairBody(request: IncomingMessage, response: ServerResponse): Promise<PairBody | null> {
  try {
    const body = await readJson(request, PAIR_BODY_BYTES);
    return { body };
  } catch (error) {
    sendJson(response, 400, { value: { error: String((error as Error)?.message ?? error) } });
    return null;
  }
}

/**
 * Trades a live pairing code for a session of the browser's own, which it is given as a cookie. A wrong, used or old code is refused.
 * @param context the board's state
 * @param response the response the answer is sent in
 * @param body the pairing request's body, with its code
 */
function redeemCode(context: BoardContext, response: ServerResponse, body: Json): void {
  if (!context.pairing.redeem(body.code)) return sendJson(response, 401, { value: { error: "That code is wrong, used or out of date. Run atomaut ticket:pair for a new one." } });
  sendJson(response, 200, { value: { paired: true }, headers: { "Set-Cookie": `${COOKIE}=${context.sessions.open()}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_SECONDS}` } });
}

/**
 * What the request is paired by: the board key in its `x-ticket-token` header, a paired browser's session in its cookie when it sends no
 * header, or nothing.
 * @param request the request as it came in from the socket
 * @param key this machine's board key
 * @param sessions the browser sessions the cookie is looked for in
 */
export function pairedBy(request: Pick<IncomingMessage, "headers">, key: string, sessions: Pick<BrowserSessions, "holds">): "key" | "browser" | null {
  const header = request.headers["x-ticket-token"];
  if (header !== undefined) return isSameSecret(String(header), key) ? "key" : null;
  const cookie = String(request.headers.cookie ?? "").split(";").map((part) => part.trim()).find((part) => part.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
  return cookie !== undefined && sessions.holds(cookie) ? "browser" : null;
}

function sendPairPage(response: ServerResponse): void {
  response.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Content-Security-Policy": PAGE_CSP });
  response.end(readFileSync(PAIR_PAGE, "utf8"));
}

/**
 * The `Host` and `Origin` values the exposure answers to for a request. The name is asked only for a `Host` that is not this server's loopback, so a hostile one costs no call.
 * @param exposure the exposure plugin that serves the page, or absent
 * @param request the request as it came in from the socket
 * @param port the port the board listens on
 */
async function servedFor(exposure: Exposure | undefined, request: IncomingMessage, port: number): Promise<Served | undefined> {
  const ports = exposure?.ports() ?? null;
  if (exposure === undefined || ports === null) return undefined;
  const host = String(request.headers.host ?? "");
  if (host === `127.0.0.1:${port}` || host === `localhost:${port}`) return undefined;
  const name = await exposure.machineName();
  if (name === null) return undefined;
  const address = { name, port: ports.ui };
  return { hosts: exposure.hosts(address), origins: exposure.origins(address) };
}

function connectionsView(read: Pick<ConnectionsRead, "connections" | "refusal">) {
  return { connections: read.connections.map(({ name, kind }) => ({ name, kind })), refusal: read.refusal };
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  try {
    await serve();
  } catch (error) {
    process.stderr.write(`ticket:ui: ${String((error as Error)?.message ?? error)}\n`);
    process.exit(startExitCode(error));
  }
}
