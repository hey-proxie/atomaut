// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the page's service is a real handler on 127.0.0.1 with a state directory of its own and a forward that records its calls; nothing reaches `gh`, `herdr` or `git`
/** HEY-30: only a paired page writes how long it took to draw, the report is checked and kept with the time it arrived, and it goes to no instance. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { tmpDir } from "../lib/tmp-fixture.ts";
import { boardKey, boardKeyPath } from "./board-key.ts";
import { browserSessions, browserSessionsPath } from "./browser-sessions.ts";
import { createConnections, type ConnectionsRead } from "./connections.ts";
import { pageDrawsPath } from "./page-draws-file.ts";
import type { Forward } from "./remote-proxy.ts";
import { createUi } from "./ui-server.ts";

const draw = { page: "Plugins", kind: "first-load", ms: 640, skeleton: true };

/** The page's service over a state directory of its own: its key, a cookie of a paired browser, the draws file, and every call it forwarded to an instance. */
type Service = Readonly<{ key: string; cookie: string; file: string; forwarded: string[]; post: (body: unknown, headers: Record<string, string>) => Promise<Response>; close: () => Promise<void> }>;

/** Run `check` against a service that serves the draws route, or, when `options` say `draws: false`, one made without a draws file; the service is closed after it. */
async function served(check: (service: Service) => Promise<void>, options: Readonly<{ draws?: boolean }> = {}): Promise<void> {
  const service = await serviceOf(options);
  try {
    await check(service);
  } finally {
    await service.close();
  }
}

/** A service over a state directory of its own, with the draws route unless `draws` is false. */
async function serviceOf({ draws = true }: Readonly<{ draws?: boolean }>): Promise<Service> {
  const stateDir = tmpDir("ticket-ui-draws-");
  const key = boardKey(boardKeyPath(stateDir));
  const sessions = browserSessions(browserSessionsPath(stateDir));
  const file = pageDrawsPath(stateDir);
  const forwarded: string[] = [];
  const forward: Forward = async (_target, request) => {
    forwarded.push(`${request.method} ${request.path}`);
    return { status: 200, body: "{}" };
  };
  const read: ConnectionsRead = { connections: [{ name: "local", kind: "local" }], refusal: null, migrated: null };
  const connections = createConnections(read.connections, { local: { port: 1, keyPath: boardKeyPath(stateDir) } });
  const page = await listen((port) => createUi({ port, key, sessions, read, connections, forward, uiBuilds: [], ...(draws ? { pageDraws: file } : {}) }).handle);
  const post = (body: unknown, headers: Record<string, string>) => fetch(`${page.base}/api/page-draws`, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
  return { key, cookie: `ticket_session=${sessions.open()}`, file, forwarded, post, close: async () => { await page.close(); connections.close(); } };
}

/** A server for `handle` on a free port on 127.0.0.1: its base address, and what closes it. */
async function listen(handle: (port: number) => (req: IncomingMessage, res: ServerResponse) => Promise<void>) {
  const probe = createServer();
  await new Promise<void>((done) => probe.listen(0, "127.0.0.1", done));
  const port = (probe.address() as { port: number }).port;
  await new Promise<void>((done) => probe.close(() => done()));
  const handler = handle(port);
  const server = createServer((req, res) => { void handler(req, res); });
  await new Promise<void>((done) => server.listen(port, "127.0.0.1", done));
  return { base: `http://127.0.0.1:${port}`, close: () => new Promise<void>((done) => server.close(() => done())) };
}

/** The status and the answer's JSON of `answer`. */
const verdictOf = async (answer: Response): Promise<readonly [number, unknown]> => [answer.status, await answer.json()];

/** The stored `line` is the report sent, with when it arrived: at `before` or after, and not after now. */
function assertArrivedSince(line: Readonly<Record<string, unknown>>, before: number): void {
  const { at, ...kept } = line;
  assert.deepEqual(kept, draw);
  assert.ok(typeof at === "number" && at >= before && at <= Date.now(), `at is when it arrived, not ${String(at)}`);
}

test("HEY-30: a paired browser's report is kept as one line of the page, the kind, the time, the flag and when it arrived", () => served(async (service) => {
  const before = Date.now();
  assert.deepEqual(await verdictOf(await service.post(draw, { cookie: service.cookie })), [200, { stored: true }]);
  const line = JSON.parse(readFileSync(service.file, "utf8")) as Record<string, unknown>;
  assert.deepEqual(Object.keys(line), ["page", "kind", "ms", "skeleton", "at"]);
  assertArrivedSince(line, before);
  assert.deepEqual(service.forwarded, []);
}));

/** The `answer` is the pairing wall's: a 401 that says how to pair. */
async function assertAsksToPair(answer: Promise<Response>): Promise<void> {
  const [status, body] = await verdictOf(await answer);
  assert.equal(status, 401);
  assert.match((body as { error: string }).error, /this browser is not paired/);
}

test("HEY-30: a request with no key and no paired cookie gets the pairing answer, and nothing is stored", () => served(async (service) => {
  for (const headers of [{}, { "x-ticket-token": "not the key" }, { cookie: "ticket_session=forged" }] as Record<string, string>[]) await assertAsksToPair(service.post(draw, headers));
  assert.equal(existsSync(service.file), false);
}));

test("HEY-30: the board's key writes no report: a script has no page to draw, so it gets a 403", () => served(async (service) => {
  assert.deepEqual(await verdictOf(await service.post(draw, { "x-ticket-token": service.key })), [403, { error: "only a paired page reports how it drew" }]);
  assert.equal(existsSync(service.file), false);
}));

test("HEY-30: a report with any other key, a value of the wrong type, or a body that is not a report is a 400 and is not stored", () => served(async (service) => {
  for (const body of [{ ...draw, ticket: "the text of HEY-30" }, { ...draw, ms: "640" }, { ...draw, page: "Sidebar" }, "not json", { ...draw, page: "x".repeat(4096) }]) {
    assert.equal((await service.post(body, { cookie: service.cookie })).status, 400, JSON.stringify(body).slice(0, 80));
  }
  assert.equal(existsSync(service.file), false);
}));

test("HEY-30: a report the file cannot take is a 500", () => served(async (service) => {
  mkdirSync(service.file, { recursive: true });
  assert.deepEqual(await verdictOf(await service.post(draw, { cookie: service.cookie })), [500, { error: "the report could not be kept" }]);
}));

test("HEY-30: a service given no draws file serves no route for it", () => served(async (service) => {
  assert.equal((await service.post(draw, { cookie: service.cookie })).status, 404);
}, { draws: false }));
