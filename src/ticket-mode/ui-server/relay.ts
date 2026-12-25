/**
 * The board's calls to an instance and a worker link's redirect to its terminal (A11-93, A11-129): a paired browser's call is passed on to the instance, and a worker link
 * is redirected with the terminal's pairing code in it, or answered with the page of a run that has ended.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Connections } from "../remote-access/connections.ts";
import { API_BODY_BYTES, readJson, sendJson } from "../board-routes/local-http.ts";
import type { LastKnown } from "../remote-access/last-known.types.ts";
import { proxy } from "../remote-access/remote-proxy.ts";
import type { Forward } from "../remote-access/remote-proxy.types.ts";
import { endedPage, type EndedRun } from "./pages.ts";
import { sameTerminal, terminalRunAt } from "./terminal-link.ts";

/** What the board holds of its connections and of the instances' transport, which a call and a worker link are passed on with. */
export type Relay = Readonly<{ connections: Connections; forward: Forward | undefined; lastKnown: LastKnown | undefined }>;

/** Who a request is from, with its response: what paired it, and the request and response themselves. */
export type Exchange = Readonly<{ request: IncomingMessage; response: ServerResponse; by: "key" | "browser" }>;

/** A connection and the worker link that is followed for it. */
type WorkerLink = Readonly<{ name: string; link: string | null }>;

/** A call to a connection's instance: the connection and the path, with its query, the instance is asked for. */
type CallTarget = Readonly<{ name: string; path: string }>;

/**
 * A paired browser's follow of a worker link: a redirect to the link with the connection's terminal pairing code in it (A11-93). A failed mint
 * redirects to the plain link, and the code is never logged or answered anywhere but the `Location` of this response.
 * @param ctx the board's state
 * @param exchange the request, its response, and what paired the browser
 * @param worker the connection the link is for, and the worker's address from the link parameter
 */
export async function workerLink(ctx: Relay, exchange: Exchange, worker: WorkerLink): Promise<void> {
  const { response, by } = exchange;
  if (ctx.connections.get(worker.name) === undefined) return sendJson(response, 404, { value: { error: `no connection ${worker.name}` } });
  if (by !== "browser") return sendJson(response, 403, { value: { error: "only a paired browser is passed on to an instance" } });
  if (worker.link === null) return sendJson(response, 400, { value: { error: "name the worker's address in the link parameter" } });
  return workerRedirect(ctx, response, { name: worker.name, link: worker.link });
}

/**
 * The redirect of a worker link to its terminal, or the ended page when the run is over, or the answer of a failed lookup.
 * @param ctx the board's state
 * @param response the response the redirect is sent in
 * @param worker the connection the link is for, and the worker's address from the link parameter
 */
async function workerRedirect(ctx: Relay, response: ServerResponse, worker: Readonly<{ name: string; link: string }>): Promise<void> {
  const target = await terminalAddress(ctx, response, worker);
  if (target === null) return;
  const run = await terminalRunAt({ connections: ctx.connections, forward: ctx.forward, name: worker.name, link: worker.link });
  if (run.state === "ended") return sendEnded(response, worker.name, run);
  const code = await mintedCode(ctx, worker.name);
  const location = typeof code === "string" ? `${target}${target.includes("?") ? "&" : "?"}pair=${code}` : target;
  response.writeHead(302, { Location: location, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
  response.end();
}

/**
 * The terminal address of a worker link, checked against the instance's own. A refused lookup is answered, and null is returned then.
 * @param ctx the board's state
 * @param response the response a refusal is sent in
 * @param worker the connection the link is for, and the worker's address from the link parameter
 */
async function terminalAddress(ctx: Relay, response: ServerResponse, worker: Readonly<{ name: string; link: string }>): Promise<string | null> {
  const [status, config] = await proxy(ctx.connections, worker.name, { request: { method: "GET", path: "/api/config", body: null }, forward: ctx.forward });
  if (status !== 200) {
    sendJson(response, status, { value: config });
    return null;
  }
  return configuredTarget(response, worker, config);
}

/**
 * The address a worker link is sent to, when the instance's own terminal address is the one it names. Otherwise the refusal is answered and null is returned.
 * @param response the response a refusal is sent in
 * @param worker the connection the link is for, and the worker's address from the link parameter
 * @param config the instance's configuration
 */
function configuredTarget(response: ServerResponse, worker: Readonly<{ name: string; link: string }>, config: unknown): string | null {
  const template = (config as { terminal?: unknown }).terminal;
  const target = typeof template === "string" ? sameTerminal(worker.link, template) : null;
  if (target === null) {
    sendJson(response, 400, { value: { error: `that address is not ${worker.name}'s worker terminal` } });
    return null;
  }
  return target;
}

/**
 * The terminal pairing code the instance mints for a worker link, or undefined when it mints none.
 * @param ctx the board's state
 * @param name the connection the link is for
 */
async function mintedCode(ctx: Relay, name: string): Promise<unknown> {
  const [minted, answer] = await proxy(ctx.connections, name, { request: { method: "POST", path: "/api/terminal-pair", body: "{}" }, forward: ctx.forward });
  return minted === 200 && typeof answer === "object" && answer !== null ? (answer as { code?: unknown }).code : undefined;
}

/**
 * A paired browser's call to a connection's instance. A script holding the board key is not passed on. A worker's code is asked for by its worker link,
 * which hands it on in a redirect, and never answered to the page's own call.
 * @param ctx the board's state
 * @param exchange the request, its response, and what paired the browser
 * @param target the connection, and the path with its query the instance is asked for
 */
export async function proxyConnection(ctx: Relay, exchange: Exchange, target: CallTarget): Promise<void> {
  const { request, response, by } = exchange;
  if (ctx.connections.get(target.name) === undefined) return sendJson(response, 404, { value: { error: `no connection ${target.name}` } });
  if (by !== "browser") return sendJson(response, 403, { value: { error: "only a paired browser is passed on to an instance" } });
  if (target.path.split("?")[0] === "/api/terminal-pair") return sendJson(response, 403, { value: { error: "a worker's pairing code comes from its worker link, not from a call" } });
  const read = await readCallBody(request, response);
  if (read === null) return;
  const [status, value] = await proxy(ctx.connections, target.name, { request: { method: request.method ?? "GET", path: target.path, body: read.body }, forward: ctx.forward, lastKnown: ctx.lastKnown });
  sendJson(response, status, { value });
}

/**
 * The body of a call to an instance, as the instance is sent it, or null when it cannot be read: the 400 is sent then.
 * @param request the request as it came in from the socket
 * @param response the response a refusal is sent in
 */
async function readCallBody(request: IncomingMessage, response: ServerResponse): Promise<Readonly<{ body: string | null }> | null> {
  try {
    const body = request.method === "POST" ? JSON.stringify(await readJson(request, API_BODY_BYTES)) : null;
    return { body };
  } catch (err) {
    sendJson(response, 400, { value: { error: String((err as Error)?.message ?? err) } });
    return null;
  }
}

/**
 * The run that holds a worker link's terminal is ended: its page is sent, with no redirect and no code.
 * @param response the response the page is sent in
 * @param connection the connection the run is on
 * @param ended the run that ended
 */
function sendEnded(response: ServerResponse, connection: string, ended: EndedRun): void {
  response.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'" });
  response.end(endedPage(connection, ended));
}
