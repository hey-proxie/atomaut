/**
 * The board's calls to an instance and a worker link's redirect to its terminal (A11-93, A11-129): a paired browser's call is passed on to the instance, and a worker link
 * is redirected with the terminal's pairing code in it, or answered with the page of a run that has ended.
 */
import type { IncomingMessage, ServerResponse } from "node:http";

import { API_BODY_BYTES, readJson, sendJson } from "../board-routes/local-http.ts";
import { proxy } from "../remote-access/remote-proxy.ts";
import { SERVICE_PAGE_CSP } from "./build-serving.ts";
import type { EndedRun } from "./index.types.ts";
import { endedPage } from "./pages.ts";
import type { BodyRead, CallTarget, CodeReply, ConnectionLink, Exchange, Relay, TerminalReply, WorkerLink } from "./relay.types.ts";
import { sameTerminal, terminalRunAt } from "./terminal-link.ts";
/**
 * A paired browser's follow of a worker link: a redirect to the link with the connection's terminal pairing code in it (A11-93). A failed mint
 * redirects to the plain link, and the code is never logged or answered anywhere but the `Location` of this response.
 * @param context the board's state
 * @param exchange the request, its response, and what paired the browser
 * @param worker the connection the link is for, and the worker's address from the link parameter
 */
export async function workerLink(context: Relay, exchange: Exchange, worker: WorkerLink): Promise<void> {
  const { response, by } = exchange;
  if (context.connections.get(worker.name) === undefined) return sendJson(response, 404, { value: { error: `no connection ${worker.name}` } });
  if (by !== "browser") return sendJson(response, 403, { value: { error: "only a paired browser is passed on to an instance" } });
  if (worker.link === null) return sendJson(response, 400, { value: { error: "name the worker's address in the link parameter" } });
  return workerRedirect(context, response, { name: worker.name, link: worker.link });
}

/**
 * The redirect of a worker link to its terminal, or the ended page when the run is over, or the answer of a failed lookup.
 * @param context the board's state
 * @param response the response the redirect is sent in
 * @param worker the connection the link is for, and the worker's address from the link parameter
 */
async function workerRedirect(context: Relay, response: ServerResponse, worker: Readonly<ConnectionLink>): Promise<void> {
  const target = await terminalAddress(context, response, worker);
  if (target === null) return;
  const run = await terminalRunAt({ connections: context.connections, forward: context.forward, name: worker.name, link: worker.link });
  if (run.state === "ended") return sendEnded(response, worker.name, run);
  const code = await mintedCode(context, worker.name);
  const location = typeof code === "string" ? `${target}${target.includes("?") ? "&" : "?"}pair=${code}` : target;
  response.writeHead(302, { Location: location, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
  response.end();
}

/**
 * The terminal address of a worker link, checked against the instance's own. A refused lookup is answered, and null is returned then.
 * @param context the board's state
 * @param response the response a refusal is sent in
 * @param worker the connection the link is for, and the worker's address from the link parameter
 */
async function terminalAddress(context: Relay, response: ServerResponse, worker: Readonly<ConnectionLink>): Promise<string | null> {
  const [status, config] = await proxy(context.connections, worker.name, { request: { method: "GET", path: "/api/config", body: null }, forward: context.forward });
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
function configuredTarget(response: ServerResponse, worker: Readonly<ConnectionLink>, config: unknown): string | null {
  const template = (config as TerminalReply).terminal;
  const target = typeof template === "string" ? sameTerminal(worker.link, template) : null;
  if (target === null) {
    sendJson(response, 400, { value: { error: `that address is not ${worker.name}'s worker terminal` } });
    return null;
  }
  return target;
}

/**
 * The terminal pairing code the instance mints for a worker link, or undefined when it mints none.
 * @param context the board's state
 * @param name the connection the link is for
 */
async function mintedCode(context: Relay, name: string): Promise<unknown> {
  const [minted, answer] = await proxy(context.connections, name, { request: { method: "POST", path: "/api/terminal-pair", body: "{}" }, forward: context.forward });
  return minted === 200 && typeof answer === "object" && answer !== null ? (answer as CodeReply).code : undefined;
}

/**
 * A paired browser's call to a connection's instance. A script holding the board key is not passed on. A worker's code is asked for by its worker link,
 * which hands it on in a redirect, and never answered to the page's own call.
 * @param context the board's state
 * @param exchange the request, its response, and what paired the browser
 * @param target the connection, and the path with its query the instance is asked for
 */
export async function proxyConnection(context: Relay, exchange: Exchange, target: CallTarget): Promise<void> {
  const { request, response, by } = exchange;
  if (context.connections.get(target.name) === undefined) return sendJson(response, 404, { value: { error: `no connection ${target.name}` } });
  if (by !== "browser") return sendJson(response, 403, { value: { error: "only a paired browser is passed on to an instance" } });
  if (target.path.split("?", 1)[0] === "/api/terminal-pair") return sendJson(response, 403, { value: { error: "a worker's pairing code comes from its worker link, not from a call" } });
  const read = await readCallBody(request, response);
  if (read === null) return;
  const [status, value] = await proxy(context.connections, target.name, { request: { method: request.method ?? "GET", path: target.path, body: read.body }, forward: context.forward, lastKnown: context.lastKnown });
  sendJson(response, status, { value });
}

/**
 * The body of a call to an instance, as the instance is sent it, or null when it cannot be read: the 400 is sent then.
 * @param request the request as it came in from the socket
 * @param response the response a refusal is sent in
 */
async function readCallBody(request: IncomingMessage, response: ServerResponse): Promise<Readonly<BodyRead> | null> {
  try {
    const body = request.method === "POST" ? JSON.stringify(await readJson(request, API_BODY_BYTES)) : null;
    return { body };
  } catch (error) {
    sendJson(response, 400, { value: { error: String((error as Error)?.message ?? error) } });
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
    "Content-Security-Policy": SERVICE_PAGE_CSP });
  response.end(endedPage(connection, ended));
}
