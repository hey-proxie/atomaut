// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the page's service is a real handler on 127.0.0.1 with a state directory of its own and a forward that records its calls; nothing reaches `gh`, `herdr` or `git`
/** HEY-22: only a paired page writes a report of the update it showed, the report is checked and kept in the reports file, and it goes to no instance. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpDir } from "../lib/tmp-fixture.ts";
import { boardKey, boardKeyPath } from "./board-key.ts";
import { browserSessions, browserSessionsPath } from "./browser-sessions.ts";
import { createConnections, type ConnectionsRead } from "./connections.ts";
import type { PageReport } from "./page-reports.ts";
import { pageReportsPath, readPageReports } from "./page-reports-file.ts";
import type { Forward } from "./remote-proxy.ts";
import { createUi } from "./ui-server.ts";

const report = (over: Partial<PageReport> = {}): PageReport => ({
  id: "r1", connection: "local", page: "Tickets", from: "v0.323.0", to: "v0.324.0", views: ["updating", "back"], updatingAt: 1_000, slowAt: null, backAt: 2_000, ...over,
});

/** The page's service over a state directory of its own: its key, a cookie of a paired browser, the reports file, and every call it forwarded to an instance. */
type Service = Readonly<{ base: string; key: string; cookie: string; file: string; stateDir: string; forwarded: string[]; post: (body: unknown, headers: Record<string, string>) => Promise<Response>; close: () => Promise<void> }>;

/** Run `check` against a service that serves the reports route, or, when `options` say `reports: false`, one made without a reports file; the service is closed after it. */
async function served(check: (service: Service) => Promise<void>, options: Readonly<{ reports?: boolean }> = {}): Promise<void> {
  const service = await serviceOf(options);
  try {
    await check(service);
  } finally {
    await service.close();
  }
}

/** A service over a state directory of its own, with the reports route unless the `options` say `reports: false` (`reports` is true unless they do). */
async function serviceOf({ reports = true }: Readonly<{ reports?: boolean }>): Promise<Service> {
  const stateDir = tmpDir("ticket-ui-reports-");
  const key = boardKey(boardKeyPath(stateDir));
  const sessions = browserSessions(browserSessionsPath(stateDir));
  const file = pageReportsPath(stateDir);
  const forwarded: string[] = [];
  const forward: Forward = async (_target, request) => {
    forwarded.push(`${request.method} ${request.path}`);
    return { status: 200, body: "{}" };
  };
  const read: ConnectionsRead = { connections: [{ name: "local", kind: "local" }], refusal: null, migrated: null };
  const connections = createConnections(read.connections, { local: { port: 1, keyPath: boardKeyPath(stateDir) } });
  const page = await listen((port) => createUi({ port, key, sessions, read, connections, forward, uiBuilds: [], ...(reports ? { pageReports: file } : {}) }).handle);
  const post = (body: unknown, headers: Record<string, string>) => fetch(`${page.base}/api/page-reports`, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
  return { base: page.base, key, cookie: `ticket_session=${sessions.open()}`, file, stateDir, forwarded, post, close: async () => { await page.close(); connections.close(); } };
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

/** Every file under `dir` but `except`, with its bytes. */
const others = (dir: string, except: string): string[] => readdirSync(dir, { recursive: true, encoding: "utf8" }).sort().flatMap((name) => {
  const path = join(dir, name);
  return path === except || !statSync(path).isFile() ? [] : [`${name} ${readFileSync(path, "utf8")}`];
});

/** The status and the answer's JSON of `answer`. */
const verdictOf = async (answer: Response): Promise<readonly [number, unknown]> => [answer.status, await answer.json()];

/** The status and the refusal's sentence of `answer`. */
const refusalOf = async (answer: Response): Promise<readonly [number, string]> => [answer.status, String(((await answer.json()) as { error?: unknown }).error)];

test("HEY-22: a paired browser's report is stored in the reports file, and answered as stored", () => served(async (service) => {
  assert.deepEqual(await verdictOf(await service.post(report(), { cookie: service.cookie })), [200, { stored: true }]);
  assert.deepEqual(readPageReports(service.file).updates, [{ from: "v0.323.0", to: "v0.324.0", pages: [report()] }]);
}));

test("HEY-22: a report sent twice is kept once, and both are answered as stored", () => served(async (service) => {
  assert.equal((await service.post(report(), { cookie: service.cookie })).status, 200);
  assert.equal((await service.post(report(), { cookie: service.cookie })).status, 200);
  assert.equal(readPageReports(service.file).updates[0].pages.length, 1);
}));

test("HEY-22: a request with no key and no cookie gets the pairing answer, as every call does, and nothing is stored", () => served(async (service) => {
  const [status, error] = await refusalOf(await service.post(report(), {}));
  assert.equal(status, 401);
  assert.match(error, /this browser is not paired/);
  assert.equal((await service.post(report(), { "x-ticket-token": "not the key" })).status, 401);
  assert.equal((await service.post(report(), { cookie: "ticket_session=forged" })).status, 401);
  assert.equal(existsSync(service.file), false);
}));

test("HEY-22: the board's key writes no report: a script has no page to report, so it gets a 403", () => served(async (service) => {
  const [status, error] = await refusalOf(await service.post(report(), { "x-ticket-token": service.key }));
  assert.equal(status, 403);
  assert.match(error, /only a paired page/);
  assert.equal(existsSync(service.file), false);
}));

test("HEY-22: a write from another origin gets the 403 every write does, and its own origin writes", () => served(async (service) => {
  assert.equal((await service.post(report(), { cookie: service.cookie, Origin: "http://evil.example" })).status, 403);
  assert.equal(existsSync(service.file), false);
  assert.equal((await service.post(report(), { cookie: service.cookie, Origin: service.base })).status, 200);
}));

test("HEY-22: a report holds only views, so an extra key is a 400 with the reason, and nothing is stored", () => served(async (service) => {
  const answer = await refusalOf(await service.post({ ...report(), ticket: "the text of HEY-22" }, { cookie: service.cookie }));
  assert.deepEqual(answer, [400, 'a page report holds id, connection, page, from, to, views, updatingAt, slowAt, backAt and no other key (it has "ticket")']);
  assert.equal(existsSync(service.file), false);
}));

test("HEY-22: a page that is not the board's, and a page that never reached Back, are each a 400 and nothing is stored", () => served(async (service) => {
  assert.equal((await service.post({ ...report(), page: "Sidebar" }, { cookie: service.cookie })).status, 400);
  assert.equal((await service.post({ ...report(), views: ["updating"] }, { cookie: service.cookie })).status, 400);
  assert.equal(existsSync(service.file), false);
}));

test("HEY-22: a body that is not JSON, and one over 2 KiB, are each a 400 and nothing is stored", () => served(async (service) => {
  assert.deepEqual(await refusalOf(await service.post("{not json", { cookie: service.cookie })), [400, "a request body must be valid JSON"]);
  assert.deepEqual(await refusalOf(await service.post({ ...report(), id: "x".repeat(3_000) }, { cookie: service.cookie })), [400, "a request body over 2048 bytes"]);
  assert.equal(existsSync(service.file), false);
}));

test("HEY-22: a stored report changes no other file of the state directory, and calls no connection", () => served(async (service) => {
  mkdirSync(join(service.stateDir, "tickets"), { recursive: true });
  writeFileSync(join(service.stateDir, "tickets", "queue.json"), JSON.stringify({ entries: [], max: 1, paused: false }));
  const before = others(service.stateDir, service.file);
  assert.equal((await service.post(report(), { cookie: service.cookie })).status, 200);
  assert.deepEqual(others(service.stateDir, service.file), before);
  assert.deepEqual(service.forwarded, [], "no instance was asked");
  assert.deepEqual(readdirSync(join(service.stateDir, "tickets")).filter((name) => name.endsWith(".tmp")), []);
}));

test("HEY-22: a service made without a reports file does not serve the route, as one from before it", () => served(async (service) => {
  assert.deepEqual(await verdictOf(await service.post(report(), { cookie: service.cookie })), [404, { error: "no route POST /api/page-reports" }]);
}, { reports: false }));
