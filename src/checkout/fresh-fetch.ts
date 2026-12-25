// @ts-check
/**
 * This file carries only what the Linear client uses of `fetch`: a method, headers, a string or bytes body, an abort signal and redirects.
 */
import { request as httpRequest } from "node:http";
import type { ClientRequest, IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import type { LookupFunction } from "node:net";
import { callClock } from "../ticks/call-phases.ts";
import type { Answer, ArmCallInput, Connecting, Fail, Fetch, Hop, Hopped, RedirectedCall, RedirectInput, RequestOfInput, Succeed } from "./fresh-fetch.types.ts";
import type { CallClock } from "../ticks/call-phases.types.ts";

/** How long one call may take, from the start to the last byte read, when the caller names none: under the outside client's 10 s, so this call's error, which names the phase, is the one logged. */
export const FRESH_FETCH_TIMEOUT_MS = 9_500;
/**
 * How long each of a host's addresses but the last has to accept the connection before the next is tried (A11-345). Node's own is 250 ms, which failed about 1 call in 40 to Linear from the board's host with
 * `ETIMEDOUT` at 500 ms (two IPv4 addresses): a lost SYN is sent again only after 1 s, so no connection that lost one could ever be made.
 */
const CONNECT_ATTEMPT_MS = 2_500;
/** {@link CONNECT_ATTEMPT_MS} as a request's options. Spread into them: Node hands it to the socket, and its types do not name it on a request. */
const CONNECT_OPTIONS = { autoSelectFamilyAttemptTimeout: CONNECT_ATTEMPT_MS };
/** The redirects a call follows before it is refused, as `fetch` does at 20: a download is redirected once. */
const MAX_REDIRECTS = 5;
const REDIRECTED = new Set([301, 302, 303, 307, 308]);
/** A status that has no body, which a `Response` must be built without. */
const NO_BODY = new Set([101, 204, 205, 304]);

/**
 * A call that did not finish in time, saying `where` it got to. A `TypeError("fetch failed")` with this cause is what the Linear client's retry reads as a failure of the connection.
 * @param where the phase the call had reached when its time ran out
 */
const timedOut = (where: string): Error => Object.assign(new Error(where), { code: "UND_ERR_HEADERS_TIMEOUT" });

/**
 * `fetch`'s own failure, as undici raises it: `TypeError("fetch failed")`, the reason in its cause, so the board's log says why (`fetch failed (ECONNRESET)`).
 * @param cause the error that ended the call
 */
const failed = (cause: unknown): TypeError => new TypeError("fetch failed", { cause });

/** Whether `next` is a different origin than `from`: a call redirected there no longer carries the `Authorization` it was made with. */
const isCrossOrigin = (from: URL, next: URL): boolean => from.origin !== next.origin;

/**
 * A `fetch` over a connection that is opened for this call and closed after it. A redirect is followed up to {@link MAX_REDIRECTS} times, without the `Authorization` header once it leaves the origin (as `fetch` does).
 * `timeoutMs` bounds each request, and `lookup` is how a test looks a host up (Node's own without it). Rejects like `fetch`: `TypeError("fetch failed")` with the reason in its cause.
 * A connection opened for one call and closed after it cannot be stale, so the loop has no idle socket to read late. The cost is one TLS handshake per call, a few tens of milliseconds.
 */
export function freshFetchWith(timeoutMs: number = FRESH_FETCH_TIMEOUT_MS, lookup?: LookupFunction): Fetch {
  return async (input, init) => {
    let step = await hopFrom({ url: new URL(input instanceof Request ? input.url : String(input)), call: init, redirects: 0 }, { timeoutMs, lookup });
    while ("next" in step) step = await hopFrom(step.next, { timeoutMs, lookup });
    return step.done;
  };
}

async function hopFrom(hop: Hop, connecting: Connecting): Promise<Hopped> {
  const { response, body } = await once(hop.url, hop.call, connecting);
  const next = nextHopOf(response, hop);
  return next === null ? { done: answerOf(response, body, response.statusCode ?? 0) } : { next };
}

function nextHopOf(response: IncomingMessage, hop: Hop): Hop | null {
  const status = response.statusCode ?? 0;
  const to = response.headers.location;
  if (to === undefined || !REDIRECTED.has(status)) return null;
  if (hop.redirects >= MAX_REDIRECTS) throw failed(new Error(`more than ${MAX_REDIRECTS} redirects`));
  return { ...redirectOf({ url: hop.url, call: hop.call, status, to }), redirects: hop.redirects + 1 };
}

function redirectOf({ url, call, status, to }: RedirectInput): RedirectedCall {
  const next = new URL(to, url);
  const headers = new Headers(call?.headers);
  if (isCrossOrigin(url, next)) headers.delete("authorization");
  const isSeeOther = status === 303 || ((status === 301 || status === 302) && call?.method === "POST");
  return { url: next, call: { ...call, headers, ...(isSeeOther ? { method: "GET", body: undefined } : {}) } };
}

function answerOf(response: IncomingMessage, body: Buffer, status: number): Response {
  const headers = new Headers();
  for (const [name, value = []] of Object.entries(response.headers)) for (const each of [value].flat()) headers.append(name, each);
  return new Response(NO_BODY.has(status) ? null : new Uint8Array(body), { status, statusText: response.statusMessage ?? "", headers });
}

/**
 * One request to `url` as `init` says, on a connection of its own, answered whole within `timeoutMs`. Rejects with `fetch failed` and the cause, or with the signal's reason.
 * Every call has a deadline of its own, so a socket that is dead and never answers fails the call instead of holding it for ever. The deadline covers the whole call: a socket that accepted the request and then went silent is no more use than one that refused it.
 * @param url the address the request goes to
 * @param init the call as `fetch` takes it
 * @param connecting how long the call may take, and how its host is looked up
 * @param connecting.timeoutMs the most time the whole call may take, in milliseconds
 * @param connecting.lookup how the host is looked up, when a test gives one
 */
function once(url: URL, init: RequestInit | undefined, { timeoutMs, lookup }: Connecting): Promise<Answer> {
  const bytes = bodyOf(init);
  return new Promise((resolve, reject) => {
    const signal = init?.signal ?? undefined;
    if (signal?.aborted) return reject(signal.reason);
    const clock = callClock({ tls: url.protocol === "https:", named: isIP(url.hostname.replaceAll(/^\[|\]$/g, "")) === 0 });
    const call = requestOf(url, init, { bytes, lookup });
    notePhases(call, clock);
    armCall(call, { signal, timeoutMs, clock, resolve, reject });
    call.end(bytes);
  });
}

/**
 * The error of a call that ran out of time, saying where the clock finds it got to.
 * @param clock the clock that says where the call got to
 * @param timeoutMs the time the call was given, in milliseconds
 */
const timeoutFailure = (clock: CallClock, timeoutMs: number): TypeError => failed(timedOut(clock.timedOut(timeoutMs)));

function armCall(call: ClientRequest, { signal, timeoutMs, clock, resolve, reject }: ArmCallInput): void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const onAbort = (): void => stop(signal?.reason);
  const done = (): void => { clearTimeout(timer); signal?.removeEventListener("abort", onAbort); };
  const fail = (error: unknown): void => { done(); reject(error); };
  const stop = (error: unknown): void => { fail(error); call.destroy(); };
  const succeed = (response: IncomingMessage) => (body: Buffer): void => { done(); resolve({ response, body }); };
  signal?.addEventListener("abort", onAbort, { once: true });
  timer = setTimeout(() => stop(timeoutFailure(clock, timeoutMs)), timeoutMs);
  call.on("error", (error) => fail(failed(error)));
  call.on("response", (response) => answerWhole(response, fail, succeed(response)));
}

/**
 * Reads the answer whole and hands it over, or fails the call with the reason its body could not be read.
 * @param response the answer the call got
 * @param fail fails the call with the error it is given
 * @param answer hands the whole body over
 */
async function answerWhole(response: IncomingMessage, fail: Fail, answer: Succeed): Promise<void> {
  try {
    answer(await readWhole(response));
  } catch (error) {
    fail(failed(error));
  }
}

/** The request of one call to `url` as `init` says, carrying `bytes`, not yet sent, on a connection of its own, its host looked up with `lookup` when one is given. */
function requestOf(url: URL, init: RequestInit | undefined, { bytes, lookup }: RequestOfInput): ClientRequest {
  const send = url.protocol === "http:" ? httpRequest : httpsRequest;
  const length = bytes === undefined ? {} : { "content-length": String(bytes.length) };
  return send(url, { method: init?.method ?? "GET", headers: { ...headersOf(init), ...length }, agent: false, ...CONNECT_OPTIONS, ...(lookup === undefined ? {} : { lookup }) });
}

/** Tells `clock` each phase `call` reaches. */
function notePhases(call: ClientRequest, clock: CallClock): void {
  call.on("socket", (socket) => {
    socket.once("lookup", (error: Error | null | undefined) => { if (!error) clock.reached("lookup"); });
    socket.once("connect", () => clock.reached("connected"));
    socket.once("secureConnect", () => clock.reached("tls"));
  });
  call.on("finish", () => clock.reached("sent"));
  call.on("response", () => clock.reached("firstByte"));
}

/** The whole body of `response`; rejects when the connection fails or closes before it ends. */
function readWhole(response: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    response.on("data", (chunk: Buffer) => { chunks.push(chunk); });
    response.on("end", () => resolve(Buffer.concat(chunks)));
    response.on("error", reject);
    response.on("aborted", () => reject(Object.assign(new Error("the connection closed before the answer ended"), { code: "UND_ERR_SOCKET" })));
  });
}

/**
 * The headers of a call as the node client takes them, with `Connection: close` set last so no caller's header can ask for the connection to stay.
 * @param init the call as `fetch` takes it, whose headers are copied
 */
function headersOf(init: RequestInit | undefined): Record<string, string> {
  const own: Record<string, string> = {};
  new Headers(init?.headers).forEach((value, name) => { own[name] = value; });
  return { ...own, connection: "close" };
}

/**
 * The body of a call as bytes, or undefined for none. A string, bytes and nothing else are sent: the Linear client sends no other.
 * @param init the call as `fetch` takes it, whose body is read
 */
function bodyOf(init: RequestInit | undefined): Buffer | undefined {
  const body = init?.body;
  if (body === undefined || body === null) return undefined;
  if (typeof body === "string") return Buffer.from(body);
  if (body instanceof Uint8Array) return Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  throw new TypeError("freshFetch sends a string or bytes as a body");
}

/** The `fetch` the board gives the tracker: a connection per call, and {@link FRESH_FETCH_TIMEOUT_MS} for each. */
export const freshFetch: Fetch = freshFetchWith();
