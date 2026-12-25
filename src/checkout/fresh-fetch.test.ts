// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the calls go to a server on the loopback address of this process; nothing leaves the machine
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { once } from "node:events";
import { Worker } from "node:worker_threads";
import { connect, createServer as createTcpServer, type AddressInfo, type LookupFunction, type Socket } from "node:net";
import { FRESH_FETCH_TIMEOUT_MS, freshFetch, freshFetchWith } from "./fresh-fetch.ts";

/** A server on a free port, which counts the connections it is given and the requests each one carried, and hands each request to `answer`. */
async function serve(answer: (connection: { requests: number }, socket: Socket, respond: (status: number, body?: string, headers?: Record<string, string>) => void) => void) {
  const connections: { requests: number }[] = [];
  const received: { method?: string; headers: IncomingMessage["headers"]; body: string }[] = [];
  const server: Server = createServer((request, response) => {
    const connection = connectionOf.get(request.socket) as { requests: number };
    connection.requests += 1;
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      received.push({ method: request.method, headers: request.headers, body: Buffer.concat(chunks).toString() });
      answer(connection, request.socket, (status, body = "", headers = {}) => { response.writeHead(status, headers); response.end(body); });
    });
  });
  const connectionOf = new WeakMap<Socket, { requests: number }>();
  server.on("connection", (socket) => { const connection = { requests: 0 }; connections.push(connection); connectionOf.set(socket, connection); });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { url, connections, received, close: () => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }) };
}

type World = Awaited<ReturnType<typeof serve>>;

async function assertFiveCallsOnOwnConnections(world: World) {
  for (let call = 0; call < 5; call += 1) {
    const response = await freshFetch(`${world.url}/graphql`, { method: "POST", headers: { Authorization: "k" }, body: "{}" });
    assert.equal(response.status, 200, `call ${call + 1}`);
  }
  assert.equal(world.connections.length, 5, "five calls, five connections");
  assert.deepEqual(world.connections.map((c) => c.requests), [1, 1, 1, 1, 1], "none carried a second request");
  assert.equal(world.received.every((r) => r.headers.connection === "close"), true, "each asked for its connection to be closed");
}

test("A11-359: every call is made on a connection of its own, which is closed after it: a server that resets the first reuse of a socket never sees one", async () => {
  const world = await serve((connection, socket, respond) => {
    if (connection.requests > 1) socket.destroy();
    else respond(200, "{}", { "content-type": "application/json" });
  });
  try {
    await assertFiveCallsOnOwnConnections(world);
  } finally {
    await world.close();
  }
});

async function assertAnswerAndRequestRoundTrip(world: World) {
  const response = await freshFetch(`${world.url}/x`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: "lin_key", Connection: "keep-alive" }, body: JSON.stringify({ query: "q" }) });
  assert.equal(response.status, 201);
  assert.equal(response.headers.get("x-request"), "r-1");
  assert.deepEqual(await response.json(), { ok: true });
  const [seen] = world.received;
  assert.deepEqual([seen.method, seen.headers.authorization, seen.headers["content-type"], seen.body], ["POST", "lin_key", "application/json", JSON.stringify({ query: "q" })]);
  assert.equal(seen.headers.connection, "close", "a caller's keep-alive does not keep the connection");
}

test("A11-359: the method, the headers and the body reach the server as given, and the answer's status, headers and body come back", async () => {
  const world = await serve((_connection, _socket, respond) => respond(201, JSON.stringify({ ok: true }), { "content-type": "application/json", "x-request": "r-1" }));
  try {
    await assertAnswerAndRequestRoundTrip(world);
  } finally {
    await world.close();
  }
});

test("A11-359: a connection that is reset fails the call as fetch does, with the reason in its cause, and one refused does the same", async () => {
  const world = await serve((_connection, socket) => socket.destroy());
  const down = `http://127.0.0.1:${(await (async () => { const s = createServer(); await new Promise<void>((r) => s.listen(0, "127.0.0.1", r)); const port = (s.address() as AddressInfo).port; await new Promise<void>((r) => s.close(() => r())); return port; })())}`;
  try {
    await assert.rejects(freshFetch(`${world.url}/x`), (err: unknown) => err instanceof TypeError && err.message === "fetch failed" && (err.cause as { code?: string }).code === "ECONNRESET");
    await assert.rejects(freshFetch(`${down}/x`), (err: unknown) => err instanceof TypeError && err.message === "fetch failed" && (err.cause as { code?: string }).code === "ECONNREFUSED");
  } finally {
    await world.close();
  }
});

async function assertDeadlineThenAbort(world: World) {
  await assert.rejects(freshFetchWith(50)(`${world.url}/x`), (err: unknown) => err instanceof TypeError && err.message === "fetch failed" && (err.cause as { code?: string }).code === "UND_ERR_HEADERS_TIMEOUT");
  const controller = new AbortController();
  const pending = freshFetch(`${world.url}/x`, { signal: controller.signal });
  setTimeout(() => controller.abort(new Error("stopped")), 20);
  await assert.rejects(pending, /stopped/);
}

test("A11-359: a server that accepts the call and says nothing fails it at its deadline, and an abort fails it at once", async () => {
  const world = await serve(() => undefined);
  try {
    await assertDeadlineThenAbort(world);
  } finally {
    await world.close();
  }
});

async function assertKeyStaysAtOrigin(origin: World, storage: World) {
  const response = await freshFetch(`${origin.url}/uploads/file.md`, { headers: { Authorization: "lin_key" } });
  assert.equal(await response.text(), "the file");
  assert.equal(origin.received[0].headers.authorization, "lin_key");
  assert.equal(storage.received[0].headers.authorization, undefined, "the key is sent to the origin it was meant for and no other");
}

test("A11-359: a redirect is followed, and the key stays behind when it leaves the origin", async () => {
  const storage = await serve((_connection, _socket, respond) => respond(200, "the file", { "content-type": "text/plain" }));
  const origin = await serve((_connection, _socket, respond) => respond(302, "", { location: `${storage.url}/stored/file.md` }));
  try {
    await assertKeyStaysAtOrigin(origin, storage);
  } finally {
    await origin.close();
    await storage.close();
  }
});

test("A11-359: an answer with no body (204) is an empty Response", async () => {
  const world = await serve((_connection, _socket, respond) => respond(204));
  try {
    const response = await freshFetch(`${world.url}/x`);
    assert.deepEqual([response.status, await response.text()], [204, ""]);
  } finally {
    await world.close();
  }
});

test("A11-359: more than five redirects fail the call as fetch fails it, and are not handed back as an answer", async () => {
  const world = await serve((_connection, _socket, respond) => respond(302, "", { location: "/again" }));
  try {
    await assert.rejects(freshFetch(`${world.url}/x`), (err: unknown) => err instanceof TypeError && err.message === "fetch failed" && /redirects/.test(String((err.cause as Error).message)));
    assert.equal(world.connections.length, 6, "the call and its five redirects");
  } finally {
    await world.close();
  }
});

/** A TCP server that takes every connection and says nothing, on a free port. */
async function silent(): Promise<{ port: number; close: () => void }> {
  const held: Socket[] = [];
  const server = createTcpServer((socket) => { held.push(socket); });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { port: (server.address() as AddressInfo).port, close: () => { for (const socket of held) socket.destroy(); server.close(); } };
}

/** Run `body`, then `close` what it used, however it ended. */
async function closing(close: () => unknown, body: () => Promise<void>): Promise<void> {
  try {
    await body();
  } finally {
    await close();
  }
}

/** What the call to `url` through `request` says it waited in. */
const waitedIn = async (request: typeof fetch, url: string): Promise<string> => {
  const thrown = await request(url).then(() => null, (err: unknown) => err as Error & { cause: Error });
  assert.ok(thrown !== null, "the call fails");
  return thrown.cause.message;
};

/** A lookup that answers 127.0.0.1 through `callback`, as `options` ask, when `host` is `board.test`, and never answers for any other name. */
const lookup: LookupFunction = (host, options, callback) => {
  if (host !== "board.test") return;
  setImmediate(() => (options.all === true ? callback(null, [{ address: "127.0.0.1", family: 4 }]) : callback(null, "127.0.0.1", 4)));
};

test("HEY-272: a call that ran out of time names every phase it reached and the ones it did not", async () => {
  const world = await silent();
  const request = freshFetchWith(100, lookup);
  await closing(world.close, async () => {
    assert.match(await waitedIn(request, `http://board.test:${world.port}/x`), /^no answer within 0\.1 s \(lookup \d+ ms, connected \d+ ms, sent \d+ ms, no first byte; timer \d+ ms late\)$/);
    assert.match(await waitedIn(request, `https://board.test:${world.port}/x`), /^no answer within 0\.1 s \(lookup \d+ ms, connected \d+ ms, no TLS, not sent, no first byte; timer \d+ ms late\)$/);
      assert.match(await waitedIn(request, `http://other.test:${world.port}/x`), /^no answer within 0\.1 s \(no lookup, no connection, not sent, no first byte; timer \d+ ms late\)$/);
  });
});

test("HEY-272: a call is cut under the outside client's 10 s, so its own error is the one logged", () => {
  assert.equal(FRESH_FETCH_TIMEOUT_MS, 9_500);
});

/** How long the busy server takes to accept again: past Node's 250 ms for each address, and before the client's kernel sends its lost SYN again at 1 s. */
const BUSY_MS = 600;

/** A server in a thread of its own that, once asked, takes no connection for {@link BUSY_MS}: with its short queue full, the kernel drops the SYN of the next, as a lossy network does. */
const BUSY_SERVER = `
  const { parentPort, workerData } = require("node:worker_threads");
  const server = require("node:http").createServer((request, response) => response.end("ok"));
  server.listen({ port: 0, host: "127.0.0.1", backlog: 1 }, () => parentPort.postMessage(server.address().port));
  parentPort.once("message", () => { parentPort.postMessage("busy"); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, workerData); });
`;

/** The addresses of a host as Linear's is from a machine with no IPv6 route, handed to `done`: two that are slow to accept, and one after each that cannot be reached. */
const twoSlowAddresses: LookupFunction = (_host, _options, done) => {
  (done as unknown as (error: null, addresses: { address: string; family: number }[]) => void)(null, [{ address: "127.0.0.1", family: 4 }, { address: "::1", family: 6 }, { address: "127.0.0.1", family: 4 }, { address: "::1", family: 6 }]);
};

/** What the busy server `server` answers a call made past its full queue; the server is ended either way. */
async function answerOfBusyServer(server: Worker): Promise<string> {
  try {
    return await answerPastAFullQueue(await busyPortOf(server));
  } finally {
    await server.terminate();
  }
}

/** What a call to the busy server on `port` answers, made once its short queue is full. */
async function answerPastAFullQueue(port: number): Promise<string> {
  const queued = [connect(port, "127.0.0.1"), connect(port, "127.0.0.1")];
  await Promise.all(queued.map((socket) => once(socket, "connect")));
  const response = await freshFetchWith(FRESH_FETCH_TIMEOUT_MS, twoSlowAddresses)(`http://linear.test:${port}/`);
  for (const socket of queued) socket.destroy();
  return response.text();
}

/** The port of `server`, once it takes no connection. */
async function busyPortOf(server: Worker): Promise<number> {
  const [port] = (await once(server, "message")) as [number];
  server.postMessage("be busy");
  await once(server, "message");
  return port;
}

test("A11-345: a connection that loses its first SYN is still made, since each address has longer than the second that passes before it is sent again", { skip: process.platform !== "linux" && "the dropped SYN of a full queue is Linux's" }, async () => {
  assert.equal(await answerOfBusyServer(new Worker(BUSY_SERVER, { eval: true, workerData: BUSY_MS })), "ok");
});
