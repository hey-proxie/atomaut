/** HEY-592: the other host being down is said within 5 s, holds no board thread, and the errors come from this host's journal in the store's place. */
import assert from "node:assert/strict";
import { type AddressInfo, createServer, type Server, type Socket } from "node:net";
import { after, test } from "node:test";

import type { OwnJournal } from "../../monitoring/own-journal/reader.types.ts";
import { standIn } from "../../monitoring/read-door/door.test.support.ts";
import { lineWith, MADE_UP_SECRETS } from "../../monitoring/secrets.test.support.ts";
import { errorsRoute } from "../board-routes/errors-route.ts";
import type { Refusal } from "../board-routes/errors-route.types.ts";
import { errorsText } from "../failure-alerts/errors.ts";
import type { ErrorsRead } from "../failure-alerts/errors.types.ts";
import { mcpDependenciesOf } from "../server/route-dependencies.ts";
import type { ErrorsAsked } from "./route.test.types.ts";
import { monitoringReadRoute } from "./route.ts";

const DOWN = "the monitoring store on the other host did not answer in 2 s: the tunnel or that host is down";
const HOUR = 3_600_000;
/** An address nothing listens on. */
const REFUSING = "http://127.0.0.1:1";

const servers: Server[] = [];
after(() => { for (const server of servers) server.close() });

/** An address that accepts and never answers. */
async function silent(): Promise<string> {
  const server = createServer((socket) => socket.on("error", () => {}));
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  server.unref();
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

const linesQuery = () => ({ method: "GET", path: "/api/monitoring/read", query: new URLSearchParams({ kind: "lines" }) });
const read = (monitoringMetrics: string) => monitoringReadRoute({ now: Date.now, monitoringMetrics }, linesQuery());
const errorOf = (body: unknown): string => (body as Refusal).error;

const journal: OwnJournal = { host: "agents", read: ({ sinceMs }) => Promise.resolve({ since: sinceMs, failedUnits: [], errors: [], ownHost: "agents" }) };

function errors(monitoringMetrics: string, { parameters = {}, own = journal }: ErrorsAsked = {}) {
  const query = new URLSearchParams({ since: String(Date.now() - HOUR), ...parameters });
  return errorsRoute({ now: Date.now, monitoringMetrics, journal: own }, { method: "GET", path: "/api/monitoring/errors", query });
}

/** Asserts that the lines read of `address` is answered `said` with a 502 in under 5 s. */
async function assertSaid(address: string, said: string): Promise<void> {
  const started = Date.now();
  assert.deepEqual(await read(address), [502, { error: said }]);
  assert.ok(Date.now() - started < 5000);
}

test("HEY-592: a refused connection, a silent address and a store with no door are each said in under 5 s", async () => {
  const old = await standIn(() => ({ status: 405, text: "no" }));
  await assertSaid(REFUSING, DOWN);
  await assertSaid(await silent(), DOWN);
  await assertSaid(old.url, "the monitoring store on the other host has no read door: it runs a release from before this one, so run `atomaut update` there");
  assert.equal(old.asked.length, 1, "nothing is read of a store with no door");
});

test("HEY-592: while a silent host is waited on, another route answers and a 50 ms timer keeps its beat", async () => {
  const beats: number[] = [];
  let last = Date.now();
  const timer = setInterval(() => {
    beats.push(Date.now() - last);
    last = Date.now();
  }, 50);
  const address = await silent();
  const answered: string[] = [];
  const inTurn = async (name: string, answer: Promise<unknown>): Promise<void> => {
    await answer;
    answered.push(name);
  };
  const other = monitoringReadRoute({ now: Date.now }, linesQuery());
  await Promise.all([inTurn("silent", read(address)), inTurn("other", other)]);
  clearInterval(timer);
  assert.deepEqual(answered, ["other", "silent"]);
  assert.ok(beats.length > 20, `${beats.length} beats in 2 s`);
  assert.ok(Math.max(...beats) < 1000, `a beat came ${Math.max(...beats)} ms late`);
});

test("HEY-592: with the store down the errors are this host's journal's, and the first line says that and why", async () => {
  const [status, body] = await errors(REFUSING) ?? [0, {}];
  const answer = body as ErrorsRead;
  assert.deepEqual([status, answer.storeDown], [200, DOWN]);
  assert.ok(errorsText(answer).startsWith(`The monitoring store could not be reached (${DOWN}). Since `));
  assert.match(errorsText(answer), /from agents's own journal only/);
});

test("HEY-592: the journal in the store's place is checked for secrets, and a board with no store gives its journal as it is", async () => {
  const example = lineWith("github-token", MADE_UP_SECRETS["github-token"] ?? "");
  const holding: OwnJournal = { host: "agents", read: ({ sinceMs }) => Promise.resolve({ since: sinceMs, failedUnits: [], errors: [{ host: "agents", unit: "a.service", kind: "k", total: 1, example }], ownHost: "agents" }) };
  const [, standing] = await errors(REFUSING, { own: holding }) ?? [0, {}];
  assert.deepEqual([(standing as ErrorsRead).errors, (standing as ErrorsRead).hidden], [[], 1]);
  const query = new URLSearchParams({ since: String(Date.now() - HOUR) });
  const [, alone] = await errorsRoute({ now: Date.now, journal: holding }, { method: "GET", path: "/api/monitoring/errors", query }) ?? [0, {}];
  assert.equal((alone as ErrorsRead).errors[0]?.example, example);
});

test("HEY-592: an ask the journal cannot answer, another host or more than 24 hours back, gets the 502", async () => {
  assert.deepEqual(await errors(REFUSING, { parameters: { host: "ai-server" } }), [502, { error: DOWN }]);
  const since = String(Date.now() - 48 * HOUR);
  assert.deepEqual(await errors(REFUSING, { parameters: { since } }), [502, { error: DOWN }]);
  const own = await errors(REFUSING, { parameters: { host: "agents" } });
  assert.equal(own?.[0], 200);
});

test("HEY-592: a journal that cannot be read either says both reasons", async () => {
  const broken: OwnJournal = { host: "agents", read: () => Promise.reject(new Error("no journal")) };
  assert.deepEqual(await errors(REFUSING, { own: broken }), [502, { error: `${DOWN}. this host's journal could not be read: no journal` }]);
});

test("HEY-592: a door that refuses the errors read gives the journal, with the door's words", async () => {
  const refusal = JSON.stringify({ error: "no floor" });
  const door = await standIn(({ path }) => (path === "/read/v1" ? { text: "{}" } : { status: 503, text: refusal }));
  const [, body] = await errors(door.url) ?? [0, {}];
  assert.equal((body as ErrorsRead).storeDown, "the monitoring store on the other host could not be read: no floor");
});

test("HEY-592: the errors reach back 30 days where the other host's store is named", async () => {
  const since = String(Date.now() - 31 * 24 * HOUR);
  const [status] = await errors(REFUSING, { parameters: { since } }) ?? [0];
  assert.equal(status, 400);
});

/** Asserts that the lines read of a door that answers its read with `text` is a 502 whose words match `said`. */
async function assertNotTheDoors(text: string, said: RegExp): Promise<void> {
  const door = await standIn(({ path }) => ({ text: path === "/read/v1" ? "{}" : text }));
  const [status, body] = await read(door.url) ?? [0, {}];
  assert.equal(status, 502);
  assert.match(errorOf(body), said);
}

test("HEY-592: a door's answer that is not JSON, or is too large, or a probe that fails, is said", async () => {
  await assertNotTheDoors("not json", /is not the read door's/);
  await assertNotTheDoors("x".repeat(2 * 1024 * 1024), /more than the read door does/);
  const failing = await standIn(() => ({ status: 500, text: "" }));
  const answer = await read(failing.url);
  assert.match(errorOf(answer?.[1]), /answered 500 to the probe/);
});

/** A store whose probe answers and whose read is cut off. */
async function dropping(): Promise<string> {
  const server = createServer((socket) => {
    socket.on("error", () => {});
    socket.once("data", (request) => answerProbeOnly(socket, String(request)));
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  server.unref();
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** Answers the probe on `socket` and closes it; any other `request` is closed without an answer. */
function answerProbeOnly(socket: Socket, request: string): void {
  if (request.startsWith("GET /read/v1 ")) socket.end("HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Length: 2\r\n\r\n{}");
  else socket.destroy();
}

test("HEY-592: a read that does not come through after the probe answered says so", async () => {
  assert.deepEqual(await read(await dropping()), [502, { error: "the monitoring store on the other host did not finish the read in 12 s" }]);
});

test("HEY-592: the errors text says what was hidden and what was cut", () => {
  const text = errorsText({ since: 0, failedUnits: [], errors: [], hidden: 2, cut: ["1 line(s) were cut to 1000 characters"] });
  assert.deepEqual(text.split("\n").slice(1), ["Hidden: 2 row(s) that look like they hold a secret.", "Cut: 1 line(s) were cut to 1000 characters."]);
});

test("HEY-592: a board's metrics address reaches its routes, so that a shipper's board asks the door", () => {
  const settings = { monitoring: { logs: null, metrics: REFUSING }, clones: {}, uiPort: 1, providers: { blocks: { reviewer: { enabled: false } } } };
  const board = { deps: { settings }, pool: {}, settings: { stateDir: "/nowhere" }, paths: {}, store: { get: () => ({}) }, now: Date.now };
  const dependencies = mcpDependenciesOf(board as unknown as Parameters<typeof mcpDependenciesOf>[0]);
  assert.deepEqual([dependencies.monitoringMetrics, dependencies.monitoringLogs], [REFUSING, undefined]);
});
