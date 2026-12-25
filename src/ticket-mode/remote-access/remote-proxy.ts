// @ts-check
import { request as httpRequest, type ClientRequest, type IncomingMessage, type RequestOptions } from "node:http";
import { request as httpsRequest } from "node:https";
import type { Readable } from "node:stream";
import { createGunzip } from "node:zlib";
import { via, type Connections } from "./connections.ts";
import type { LastKnown } from "./last-known.ts";
import { redact, Unreachable } from "./remote.ts";
import { attempt, attemptAsync } from "../../lib/attempt.ts";
import type { Connection, Target } from "./connections.types.ts";

/** A call to pass on: its method, its path from `/api` on with any query, and its JSON body, or null. */
export type ForwardRequest = Readonly<{ method: string; path: string; body: string | null }>;

/** What the instance answered. */
export type ForwardAnswer = Readonly<{ status: number; body: string }>;

/** Send a request to an instance. */
export type Forward = (target: Target, request: ForwardRequest) => Promise<ForwardAnswer>;

const FORWARD_MS = 30_000;
/** The most an instance's answer may hold. The largest is a list of tickets. */
const ANSWER_BYTES = 8 * 1024 * 1024;
const READS = new Set(["/api/config", "/api/tickets", "/api/people", "/api/projects", "/api/search", "/api/parents", "/api/pick", "/api/queue", "/api/writer", "/api/settings", "/api/plugins", "/api/health", "/api/interventions", "/api/flakes", "/api/ci-weeks", "/api/outcomes", "/api/suggestion", "/api/lessons", "/api/filings"]);
const WRITES = new Set(["/api/queue", "/api/queue-children", "/api/choice", "/api/publish", "/api/paused", "/api/max", "/api/terminal-pair", "/api/terminal-run", "/api/writer", "/api/writer/dismiss-finished", "/api/grill-ticket",
  "/api/settings/preview", "/api/settings/save", "/api/settings/restore", "/api/plugins/action", "/api/plugins/secret", "/api/readiness", "/api/lessons/edit", "/api/lessons/delete"]);
/** Reads that are passed on but never kept for an SSH connection's last known: the loop's health (A11-282) changes on every read, is polled every 10 s, and is no use once old. */
const NEVER_KEPT = new Set(["/api/health"]);
/**
 * The Settings page's edits of a file, its install, enable, disable and uninstall of a plugin (A11-163), and a plugin's secret (A11-445): they change a `.agent-org` file or a secret, which
 * only the machine that holds it may do (A11-132). So a secret typed on the page goes to this machine's own instance and never over a connection to another.
 */
const SETTINGS_EDITS = new Set(["/api/settings/preview", "/api/settings/save", "/api/settings/restore", "/api/plugins/action", "/api/plugins/secret"]);
const RUN_ACTION = /^\/api\/queue\/[A-Za-z0-9_-]+\/(amend|remove|retry|approve|respond|talk|stop|close|dismiss|apply-edit|discard-edit)$/;
/** One run in full (`GET /api/queue/<key>`, A11-270): a read, passed on, and never kept as last known, since a path for each run would push out the pages' own (`MOST_PATHS` in `last-known.ts`). */
const RUN_READ = /^\/api\/queue\/[A-Za-z0-9_-]+$/;
/** A new-ticket request's own actions: `/api/writer/<run>/stop` and `/api/writer/<run>/dismiss`. */
const WRITER_ACTION = /^\/api\/writer\/[A-Za-z0-9_-]+\/(?:stop|dismiss)$/;
/** How a forward fails when nothing is at the other end of the tunnel's socket any more: closed under the request, refused, or removed. */
const LINK_LOST = /\b(?:ECONNRESET|ECONNREFUSED|ENOENT|EPIPE)\b|socket hang up/;

/**
 * Send the request to the instance: over the tunnel's socket, or to its address. Answers are unpacked as they arrive, and the limit applies to what they unpack to.
 * The path is joined to the origin, never resolved against it, so a path such as `//elsewhere/...` stays on the instance's host.
 *
 * @param target the instance the request is sent to
 * @param given the call to pass on
 * @param given.method the HTTP method
 * @param given.path the path, from `/api` on, with any query
 * @param given.body the JSON body, or null for none
 */
export const httpForward: Forward = (target, { method, path, body }) => new Promise((done, fail) => {
  const outgoing = requestTo(target, { method, path, body }, (response) => receive(response, done, fail));
  outgoing.on("timeout", () => outgoing.destroy(new Error(`no answer within ${FORWARD_MS / 1000} seconds`)));
  outgoing.on("error", fail);
  outgoing.end(body ?? undefined);
});

function requestTo(target: Target, { method, path, body }: ForwardRequest, answered: (response: IncomingMessage) => void): ClientRequest {
  const options: RequestOptions = { method, headers: forwardHeaders(target, body), timeout: FORWARD_MS };
  if ("socket" in target.address) {
    return httpRequest({ ...options, socketPath: target.address.socket, path }, answered);
  }
  const url = new URL(`${target.address.origin}${path}`);
  return (url.protocol === "https:" ? httpsRequest : httpRequest)(url, options, answered);
}

function receive(response: IncomingMessage, done: (answer: ForwardAnswer) => void, fail: (err: unknown) => void): void {
  const unpacked: Readable = response.headers["content-encoding"] === "gzip" ? response.pipe(createGunzip()) : response;
  const chunks = keptChunks(unpacked, response);
  unpacked.on("end", () => done({ status: response.statusCode ?? 502, body: Buffer.concat(chunks).toString("utf8") }));
  unpacked.on("error", fail);
  response.on("error", fail);
}

function keptChunks(unpacked: Readable, response: IncomingMessage): Buffer[] {
  const chunks: Buffer[] = [];
  let size = 0;
  unpacked.on("data", (chunk: Buffer) => {
    size += chunk.length;
    if (size > ANSWER_BYTES) return void (unpacked.destroy(new Error(`an answer over ${ANSWER_BYTES} bytes`)), response.destroy());
    chunks.push(chunk);
  });
  return chunks;
}

/**
 * The headers an instance is sent: its own host, which its DNS-rebinding guard accepts, its key, the encoding it may pack an answer in, and the body's type and length. The browser's cookie, which is the page's session, is never among them: the page never talks to an instance.
 *
 * @param target the instance, with its host and key
 * @param body the JSON body sent, or null for none
 */
export function forwardHeaders(target: Pick<Target, "host" | "key">, body: string | null): Record<string, string> {
  return { host: target.host, "x-ticket-token": target.key, accept: "application/json", "accept-encoding": "gzip",
    ...(body === null ? {} : { "content-type": "application/json", "content-length": String(Buffer.byteLength(body)) }) };
}

/**
 * A paired browser's call to connection `name`, passed on to its instance: the status and JSON value to answer with. A connection that
 * cannot be reached answers 502 with "cannot reach <name> <how>: <reason>". An instance that refuses the key has it read again next time. An
 * ssh connection whose tunnel is found dead by a request has it opened again at once, and a GET is answered from a second try on the new one.
 *
 * With `lastKnown`, an SSH connection's page reads (a GET with no query that answered 200) are kept, and a 502 "cannot reach" answer to such a read then carries `lastKnown: { value, readAt }`
 * beside its `error`, when one was kept for that path, so the page can show what it last saw. The `error` sentence is the same as without it. A local or https connection, a POST,
 * and an instance that answered something that is not JSON are neither kept nor recalled.
 * A remote instance's files are edited on that machine, so nothing this page forwards changes them there. A page of a scope read on demand (`?assignee=&after=`) is a cursor, not a state to come back to, so only a read with no query is kept.
 *
 * @param connections the page's connections, by name
 * @param name the connection the call is for
 * @param options the call to pass on, how it is sent, and the last known answers
 * @param options.request the call to pass on
 * @param options.forward how the call is sent to the instance
 * @param options.lastKnown the last known answers kept for the page's reads, when given
 */
export async function proxy(connections: Connections, name: string, options: Readonly<{ request: ForwardRequest; forward?: Forward; lastKnown?: LastKnown }>): Promise<[number, unknown]> {
  const { request, forward = httpForward, lastKnown } = options;
  const connection = connections.get(name);
  if (connection === undefined) return [404, { error: `no connection ${name}` }];
  const refusal = refusalOf(connection, name, request);
  if (refusal !== undefined) return refusal;
  return answerOf({ connections, name, connection, request, forward, lastKnown });
}

/** A paired browser's call to one of its connections, with what passing it on needs. */
type Call = Readonly<{ connections: Connections; name: string; connection: Connection; request: ForwardRequest; forward: Forward; lastKnown: LastKnown | undefined }>;

function refusalOf(connection: Connection, name: string, request: ForwardRequest): [number, unknown] | undefined {
  const pathname = request.path.split("?")[0];
  if (!passedOn(request.method, pathname)) return [403, { error: `${request.method} ${pathname} is not passed on to an instance` }];
  if (SETTINGS_EDITS.has(pathname) && connection.kind !== "local") return [403, { error: `${name}'s settings are not changed from here: its files are edited on that machine, and this connection is ${via(connection)}` }];
  return undefined;
}

async function answerOf(call: Call): Promise<[number, unknown]> {
  const reached = await attemptAsync(() => call.connections.reach(call.name));
  if (!reached.ok) return unreachable(call, reached.error);
  const sent = await attemptAsync(() => sendOn(call, reached.value));
  if (!sent.ok) return sendFailure(call, sent.error);
  return answeredBy(call, sent.value);
}

async function answeredBy(call: Call, { answer, target }: { answer: ForwardAnswer; target: Target }): Promise<[number, unknown]> {
  call.connections.answered(call.name, target);
  if (answer.status === 401) {
    call.connections.forget(call.name);
    return cannotReach(call, `cannot reach ${call.name} ${via(call.connection)}: its instance refused the key, which is read again on the next request`);
  }
  const parsed = attempt<unknown>(() => JSON.parse(answer.body));
  if (!parsed.ok) return [502, { error: `${call.name}'s instance answered with something that is not JSON` }];
  const value = withTerminal({ pathname: call.request.path.split("?")[0], status: answer.status, target, value: parsed.value });
  if (remembersOf(call) && answer.status === 200) call.lastKnown?.remember(call.name, identityOf(call.connection), { path: call.request.path, value });
  return [answer.status, value];
}

function unreachable(call: Call, err: unknown): [number, unknown] {
  return cannotReach(call, `cannot reach ${call.name} ${via(call.connection)}: ${err instanceof Unreachable ? err.message : redact(String(err))}`);
}

function sendFailure(call: Call, err: unknown): [number, unknown] {
  if (err instanceof Unreachable) return unreachable(call, err);
  return cannotReach(call, `cannot reach ${call.name}'s instance ${via(call.connection)}: ${redact(String((err as Error)?.message ?? err))}. Is atomaut ticket:serve running there?`);
}

function cannotReach(call: Call, error: string): [number, unknown] {
  const kept = remembersOf(call) ? call.lastKnown?.recall(call.name, identityOf(call.connection), call.request.path) : undefined;
  return [502, kept === undefined ? { error } : { error, lastKnown: kept }];
}

function remembersOf(call: Call): boolean {
  const pathname = call.request.path.split("?")[0];
  return call.lastKnown !== undefined && call.connection.kind === "ssh" && call.request.method === "GET" && !call.request.path.includes("?") && !NEVER_KEPT.has(pathname) && !RUN_READ.test(pathname);
}

function identityOf(connection: Connection): string {
  return connection.kind === "ssh" ? connection.ssh : "";
}

function withTerminal({ pathname, status, target, value }: { pathname: string; status: number; target: Target; value: unknown }): unknown {
  const isConfigAnswer = pathname === "/api/config" && status === 200 && value !== null && typeof value === "object";
  if (!isConfigAnswer) return value;
  const config = value as Record<string, unknown>;
  return { ...config, terminal: target.terminal(typeof config.terminal === "string" ? config.terminal : null) };
}

/**
 * Send `request` to `target`, and the target that answered. When an ssh connection's tunnel is found dead, it is opened again at once, and a GET
 * is sent once more on the new one; a POST is not, as it may have arrived. THROWS the forward's own error, or `Unreachable` when the tunnel
 * cannot be opened again.
 *
 * @param call the page's call: its connections, which open a dead tunnel again, its connection name, its request and how it is sent
 * @param target the instance the call is first sent to
 */
async function sendOn(call: Call, target: Target): Promise<{ answer: ForwardAnswer; target: Target }> {
  try {
    return { answer: await call.forward(target, call.request), target };
  } catch (err) {
    return resendAfterLinkLoss(call, target, err);
  }
}

async function resendAfterLinkLoss(call: Call, target: Target, err: unknown): Promise<{ answer: ForwardAnswer; target: Target }> {
  if (call.connections.get(call.name)?.kind !== "ssh" || !linkLost(err)) throw err;
  const reopening = call.connections.restart(call.name, target);
  if (call.request.method !== "GET") {
    void reopening.catch(() => {});
    throw err;
  }
  const reopened = await reopening;
  return { answer: await call.forward(reopened, call.request), target: reopened };
}

/**
 * Whether a forward failed because the link under it is gone, rather than because the instance was slow or answered too much.
 *
 * @param err what the forward threw
 */
export function linkLost(err: unknown): boolean {
  return LINK_LOST.test(`${(err as NodeJS.ErrnoException)?.code ?? ""} ${String((err as Error)?.message ?? err)}`);
}

/**
 * Whether the page may make this call to an instance: one of the routes it calls there, by the method it calls it with.
 * The key opens any route the instance adds later, so a route stays closed until it is listed here. `/api/terminal-pair` is listed only because the page's service asks for a worker terminal's pairing code for a paired browser following a worker link (`ui-server.ts`), which refuses a browser's own call to it.
 *
 * @param method the HTTP method the page calls the instance with
 * @param pathname the path, without its query
 */
export function passedOn(method: string, pathname: string): boolean {
  if (method === "GET") return READS.has(pathname) || RUN_READ.test(pathname);
  if (method === "POST") return WRITES.has(pathname) || RUN_ACTION.test(pathname) || WRITER_ACTION.test(pathname);
  return false;
}
