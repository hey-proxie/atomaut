// @ts-check
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

import { BoardRefusalError } from "./board-client.ts";
import type { Answered, Body, Call, ErrorField, FakeBoard, ReceivedRequest, RequestSpec, RouteFunction, Routes, ServedBoard } from "./fake-board.test.support.types.ts";

/** A board client over `routes`, in memory, and the calls it was sent. */
export function fakeBoard(routes: Routes): FakeBoard {
  const calls: Call[] = [];
  const call = async (method: string, path: string, body: Body = {}): Promise<unknown> => {
    calls.push(method === "GET" ? { method, path } : { method, path, body });
    const [status, value] = await answerOf(routes, { method, path, body });
    if (status >= 400) throw new BoardRefusalError(status, String((value as ErrorField)?.error ?? status));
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
export async function answerOf(routes: Routes, options: RequestSpec): Promise<Answered> {
  const { method, path, body } = options;
  const route = routes[`${method} ${path}`];
  if (route === undefined) return [404, { error: `no route ${method} ${path}` }];
  return typeof route === "function" ? (route as RouteFunction)(body) : [200, route];
}

/** `routes` served on 127.0.0.1 on a free port, answering only a request that carries `key` in `x-ticket-token`, as the instance does. */
export async function serveFakeBoard(routes: Routes, key: string): Promise<ServedBoard> {
  const calls: Call[] = [];
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => { chunks.push(chunk); });
    request.on("end", () => answerReceived({ request, response, routes, key, calls, text: Buffer.concat(chunks).toString("utf8") }));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const close = (): Promise<void> => new Promise<void>((done) => server.close(() => done()));
  return { port: (server.address() as AddressInfo).port, calls, close, [Symbol.asyncDispose]: close };
}

async function answerReceived({ request, response, routes, key, calls, text }: ReceivedRequest): Promise<void> {
  const body = (text === "" ? {} : JSON.parse(text)) as Body;
  const path = (request.url ?? "/").replace(/\?answerWithin=\d+$/, "");
  calls.push({ method: request.method ?? "GET", path, body });
  const [status, value] = request.headers["x-ticket-token"] === key ? await answerOf(routes, { method: request.method ?? "GET", path, body }) : [401, { error: "this server answers only to its key" }];
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(value));
}
