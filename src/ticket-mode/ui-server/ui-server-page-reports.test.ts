// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the page's service is a real handler on 127.0.0.1 with a state directory of its own and a forward that records its calls; nothing reaches `gh`, `herdr` or `git`
/** HEY-22: only a paired page writes a report of the update it showed, the report is checked and kept in the reports file, and it goes to no instance. */
import { test } from "node:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { boardKey, boardKeyPath } from "../remote-access/board-key.ts";
import { browserSessions, browserSessionsPath } from "../remote-access/browser-sessions.ts";
import { createConnections } from "../remote-access/connections.ts";
import type { OptionalErrorBody } from "../accepted-writes/keeper.types.ts";
import type { ReportsOptions, Service, ServiceCheck } from "./ui-server-page-reports.types.ts";
import { pageReportsPath, readPageReports } from "../page-reports/page-reports-file.ts";
import type { Forward } from "../remote-access/remote-proxy.types.ts";
import { createUi } from "../ui-server.ts";
import { listen, verdictOf } from "../board-routes/ui-server-fixture.ts";
import type { PageReport } from "../page-reports/page-reports.types.ts";
import type { ConnectionsRead } from "../remote-access/connections.types.ts";
import assert from "node:assert/strict";

const report = (): PageReport => ({
  id: "r1", connection: "local", page: "Tickets", from: "v0.323.0", to: "v0.324.0", views: ["updating", "back"], updatingAt: 1_000, slowAt: null, backAt: 2_000,
});

/** Run `check` against a service that serves the reports route, or, when `options` say `reports: false`, one made without a reports file; the service is closed after it. */
async function served(check: ServiceCheck, options: ReportsOptions = {}): Promise<void> {
  await using service = await serviceOf(options);
  await check(service);
}

/** A service over a state directory of its own, with the reports route unless the `options` say `reports: false` (`reports` is true unless they do). */
async function serviceOf({ reports = true }: ReportsOptions): Promise<Service> {
  const stateDirectory = temporaryDirectory("ticket-ui-reports-");
  const key = boardKey(boardKeyPath(stateDirectory));
  const sessions = browserSessions(browserSessionsPath(stateDirectory));
  const file = pageReportsPath(stateDirectory);
  const forwarded: string[] = [];
  const forward: Forward = async (_target, request) => {
    forwarded.push(`${request.method} ${request.path}`);
    return { status: 200, body: "{}" };
  };
  const read: ConnectionsRead = { connections: [{ name: "local", kind: "local" }], refusal: null, migrated: null };
  const connections = createConnections(read.connections, { local: { port: 1, keyPath: boardKeyPath(stateDirectory) } });
  const page = await listen((port) => createUi({ port, key, sessions, read, connections, forward, uiBuilds: [], ...(reports ? { pageReports: file } : {}) }).handle);
  const post = (body: unknown, headers: Record<string, string>) => fetch(`${page.base}/api/page-reports`, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
  return {
    base: page.base, key, cookie: `ticket_session=${sessions.open()}`, file, stateDir: stateDirectory, forwarded, post,
    [Symbol.asyncDispose]: async () => { await page.close(); connections.close(); },
  };
}

/**
 * The order of two names as a plain sort puts them: by their code units.
 * @param left the first name
 * @param right the second name
 */
const byName = (left: string, right: string): number => {
  if (left === right) return 0;
  return left < right ? -1 : 1;
};

/** Every file under `directory` but `except`, with its bytes. */
const others = (directory: string, except: string): string[] => readdirSync(directory, { recursive: true, encoding: "utf8" }).toSorted(byName).flatMap((name) => {
  const path = join(directory, name);
  return path === except || !statSync(path).isFile() ? [] : `${name} ${readFileSync(path, "utf8")}`;
});

/** The status a POST of `body` to `service`, with `headers`, is answered with. */
const statusOfPost = async (service: Service, body: unknown, headers: Record<string, string>): Promise<number> => {
  const response = await service.post(body, headers);
  return response.status;
};

/** The status and the refusal's sentence of `answer`. */
const refusalOf = async (answer: Response): Promise<readonly [number, string]> => {
  const body = (await answer.json()) as OptionalErrorBody;
  return [answer.status, String(body.error)];
};

test("HEY-22: a paired browser's report is stored in the reports file, and answered as stored", () => served(async (service) => {
  const answer = await service.post(report(), { cookie: service.cookie });
  assert.deepEqual(await verdictOf(answer), [200, { stored: true }]);
  assert.deepEqual(readPageReports(service.file).updates, [{ from: "v0.323.0", to: "v0.324.0", pages: [report()] }]);
}));

test("HEY-22: a report sent twice is kept once, and both are answered as stored", () => served(async (service) => {
  assert.equal(await statusOfPost(service, report(), { cookie: service.cookie }), 200);
  assert.equal(await statusOfPost(service, report(), { cookie: service.cookie }), 200);
  assert.equal(readPageReports(service.file).updates[0].pages.length, 1);
}));

test("HEY-22: a request with no key and no cookie gets the pairing answer, as every call does, and nothing is stored", () => served(async (service) => {
  const [status, error] = await refusalOf(await service.post(report(), {}));
  assert.equal(status, 401);
  assert.match(error, /this browser is not paired/);
  assert.equal(await statusOfPost(service, report(), { "x-ticket-token": "not the key" }), 401);
  assert.equal(await statusOfPost(service, report(), { cookie: "ticket_session=forged" }), 401);
  assert.equal(existsSync(service.file), false);
}));

test("HEY-22: the board's key writes no report: a script has no page to report, so it gets a 403", () => served(async (service) => {
  const [status, error] = await refusalOf(await service.post(report(), { "x-ticket-token": service.key }));
  assert.equal(status, 403);
  assert.match(error, /only a paired page/);
  assert.equal(existsSync(service.file), false);
}));

test("HEY-22: a write from another origin gets the 403 every write does, and its own origin writes", () => served(async (service) => {
  assert.equal(await statusOfPost(service, report(), { cookie: service.cookie, Origin: "http://evil.example" }), 403);
  assert.equal(existsSync(service.file), false);
  assert.equal(await statusOfPost(service, report(), { cookie: service.cookie, Origin: service.base }), 200);
}));

test("HEY-22: a report holds only views, so an extra key is a 400 with the reason, and nothing is stored", () => served(async (service) => {
  const answer = await refusalOf(await service.post({ ...report(), ticket: "the text of HEY-22" }, { cookie: service.cookie }));
  assert.deepEqual(answer, [400, 'a page report holds id, connection, page, from, to, views, updatingAt, slowAt, backAt and no other key (it has "ticket")']);
  assert.equal(existsSync(service.file), false);
}));

test("HEY-22: a page that is not the board's, and a page that never reached Back, are each a 400 and nothing is stored", () => served(async (service) => {
  assert.equal(await statusOfPost(service, { ...report(), page: "Sidebar" }, { cookie: service.cookie }), 400);
  assert.equal(await statusOfPost(service, { ...report(), views: ["updating"] }, { cookie: service.cookie }), 400);
  assert.equal(existsSync(service.file), false);
}));

test("HEY-22: a body that is not JSON, and one over 2 KiB, are each a 400 and nothing is stored", () => served(async (service) => {
  assert.deepEqual(await refusalOf(await service.post("{not json", { cookie: service.cookie })), [400, "a request body must be valid JSON"]);
  const oversized = { ...report(), id: "x".repeat(3_000) };
  assert.deepEqual(await refusalOf(await service.post(oversized, { cookie: service.cookie })), [400, "a request body over 2048 bytes"]);
  assert.equal(existsSync(service.file), false);
}));

test("HEY-22: a stored report changes no other file of the state directory, and calls no connection", () => served(async (service) => {
  mkdirSync(join(service.stateDir, "tickets"), { recursive: true });
  writeFileSync(join(service.stateDir, "tickets", "queue.json"), JSON.stringify({ entries: [], max: 1, paused: false }));
  const before = others(service.stateDir, service.file);
  assert.equal(await statusOfPost(service, report(), { cookie: service.cookie }), 200);
  assert.deepEqual(others(service.stateDir, service.file), before);
  assert.deepEqual(service.forwarded, [], "no instance was asked");
  const tickets = readdirSync(join(service.stateDir, "tickets"));
  assert.deepEqual(tickets.filter((name) => name.endsWith(".tmp")), []);
}));

test("HEY-22: a service made without a reports file does not serve the route, as one from before it", () => served(async (service) => {
  const answer = await service.post(report(), { cookie: service.cookie });
  assert.deepEqual(await verdictOf(answer), [404, { error: "no route POST /api/page-reports" }]);
}, { reports: false }));
