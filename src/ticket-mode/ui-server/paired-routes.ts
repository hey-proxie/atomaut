/** The routes of `ticket:ui` a paired request is answered by: pairing, reports, worker links, instance calls and the build's pages. */
import type { ServerResponse } from "node:http";

import { sendJson } from "../board-routes/local-http.ts";
import type { ConnectionsRead } from "../remote-access/connections.types.ts";
import { PAIR_MINUTES } from "../remote-access/pairing.ts";
import type { BoardContext } from "./board-context.types.ts";
import { noBuildOf, redirect, sendBuild } from "./build-serving.ts";
import { proxyConnection, workerLink } from "./relay.ts";
import type { Exchange } from "./relay.types.ts";
import { movedFromNext, servedCandidates } from "./ui-build.ts";

/** A call to a connection's instance: `/c/<connection>/api/...`. */
const CONNECTION_PATH = /^\/c\/([A-Za-z0-9_-]+)(\/api\/.*)$/;

/** A paired browser's follow of a worker link: `/c/<connection>/terminal?link=<the plain link>`. */
const TERMINAL_LINK = /^\/c\/([A-Za-z0-9_-]+)\/terminal$/;

/**
 * Whether `path` is an instance call (`/api/...`) or a call to a connection's instance (`/c/...`): the paths that are never a page of the build, whatever follows them.
 * @param path the request's path
 */
export const isCallPath = (path: string): boolean => path.startsWith("/api/") || path.startsWith("/c/");

/** What `/api/connections` answers: each connection's name and how it is reached, and why the connections file was refused, or null. The UI's client names this type. */
export type ConnectionsView = ReturnType<typeof connectionsView>;

/**
 * What a paired request is answered with before the instance calls and the build's pages: the Pair page load, the pairing code, a report, and a worker link. Says whether it answered.
 * A browser that is already paired can still be shown the pairing page: a browser that leaves the session cookie off a page load but sends it with the page's own request (iPad Chrome did).
 * Its Pair is answered as paired, spending no code, so the page reloads itself onto the board. A code pairs a new browser, so only the key makes one.
 * @param context the board's state
 * @param exchange the request, its response, and what paired the browser
 */
export async function pairedFirst(context: BoardContext, exchange: Exchange): Promise<boolean> {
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
export async function pairedLast(context: BoardContext, exchange: Exchange): Promise<void> {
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

function connectionsView(read: Pick<ConnectionsRead, "connections" | "refusal">) {
  return { connections: read.connections.map(({ name, kind }) => ({ name, kind })), refusal: read.refusal };
}
