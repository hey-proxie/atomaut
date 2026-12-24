// @ts-check
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { type BoardClient, BoardRefusal } from "./board-client.ts";

type Body = Readonly<Record<string, unknown>>;
/** A route's answer: JSON it answers with 200, a function of the body that answers `[status, json]` (or a promise of it, for a board route served as it is, A11-476), or undefined for a route that is not served. */
type Answered = readonly [number, unknown];
export type Route = ((body: Body) => Answered | Promise<Answered>) | Readonly<Record<string, unknown>> | readonly unknown[] | undefined;
/**
 * Routes keyed by `METHOD /path`, each with the JSON it answers or a function of the request's body. A path no route names answers 404, so a tool that calls a route the test did not expect fails loudly.
 */
export type Routes = Readonly<Record<string, Route>>;
/** A request as the fake board received it, recorded so that a test asserts what a tool sent. */
export type Call = Readonly<{ method: string; path: string; body?: Body }>;

/** A board client over `routes`, in memory, and the calls it was sent. */
export function fakeBoard(routes: Routes): BoardClient & Readonly<{ calls: Call[] }> {
  const calls: Call[] = [];
  const call = async (method: string, path: string, body: Body = {}): Promise<unknown> => {
    calls.push(method === "GET" ? { method, path } : { method, path, body });
    const [status, value] = await answerOf(routes, { method, path, body });
    if (status >= 400) throw new BoardRefusal(status, String((value as { error?: unknown })?.error ?? status));
    return value;
  };
  return { calls, read: (path) => call("GET", path), send: (path, body) => call("POST", path, body) };
}

/**
 * The status and JSON `routes` answer a request with. PURE apart from calling a route's function.
 * @param routes the routes the board serves
 * @param options the request to answer
 * @param options.method the HTTP method of the request
 * @param options.path the request path
 * @param options.body the parsed JSON body of the request
 */
export async function answerOf(routes: Routes, options: { method: string; path: string; body: Body }): Promise<Answered> {
  const { method, path, body } = options;
  const route = routes[`${method} ${path}`];
  if (route === undefined) return [404, { error: `no route ${method} ${path}` }];
  return typeof route === "function" ? (route as (body: Body) => Answered | Promise<Answered>)(body) : [200, route];
}

/** `routes` served on 127.0.0.1 on a free port, answering only a request that carries `key` in `x-ticket-token`, as the instance does. */
export async function serveFakeBoard(routes: Routes, key: string): Promise<Readonly<{ port: number; calls: Call[]; close: () => Promise<void> }>> {
  const calls: Call[] = [];
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => answerReceived({ request, response, routes, key, calls, text: Buffer.concat(chunks).toString("utf8") }));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return { port: (server.address() as AddressInfo).port, calls, close: () => new Promise<void>((done) => server.close(() => done())) };
}

async function answerReceived({ request, response, routes, key, calls, text }: Readonly<{ request: IncomingMessage; response: ServerResponse; routes: Routes; key: string; calls: Call[]; text: string }>): Promise<void> {
  const body = (text === "" ? {} : JSON.parse(text)) as Body;
  const path = (request.url ?? "/").replace(/\?answerWithin=\d+$/, "");
  calls.push({ method: request.method ?? "GET", path, body });
  const [status, value] = request.headers["x-ticket-token"] === key ? await answerOf(routes, { method: request.method ?? "GET", path, body }) : [401, { error: "this server answers only to its key" }];
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(value));
}
