// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a board over a stub pool, a fake tracker and a plugins seam, served on a Unix socket in a temporary directory and reached through the page's proxy as an SSH connection is
import { after, test } from "node:test";
import type { Connections } from "../remote-access/connections.ts";
import type { PluginModule } from "../../plugins/manifest.types.ts";
import { defaultCatalog } from "../../plugins/registry.ts";
import { PAGE_NAMES } from "../page-reports/page-reports.ts";
import type { PageName } from "../page-reports/page-reports.ts";
import { DRAW_BUDGET_MS, drawTime, PAGE_READS, roundsOf } from "./page-reads.ts";
import { httpForward, proxy } from "../remote-access/remote-proxy.ts";
import { hostShapedQueue, serveBoard } from "../queue-view/queue-view-fixture.ts";
import { countingWire } from "./wire-fixture.ts";
import type { PluginsAnswer } from "../plugin-settings/plugins-api.types.ts";
import type { Cost, OpenGate, Closable } from "./page-timing.types.ts";
import type { Served } from "../queue-view/queue-view-fixture.types.ts";
import type { Connection, Target } from "../remote-access/connections.types.ts";
import assert from "node:assert/strict";

/** Far above any healthy read, so it ends only a read that would never answer. It is no time budget. */
const HANG_GUARD_MS = 30_000;
const CHECK_LIMIT_MS = 1500;
const LONGER_THAN_THE_GUARD_MS = 10 * HANG_GUARD_MS;
const PERSONAL: Connection = { name: "personal", kind: "ssh", ssh: "agents", agentOrg: "agent-org" };

/** What each plugin's checks find, so the plugins' answer is weighed with rows in it, at about the length a real one is. */
const CHECK_ROWS = Array.from({ length: 6 }, (_, n) => ({ name: `check ${n}`, ok: false, detail: "the sign-in this check reads has expired, and the host says so at about this length. ".repeat(2), fix: "sign in again on the host" }));

/**
 * The plugins whose checks are still running until `ended` settles.
 * @param ended what every check waits for
 * @param limitMs how long the page lets a check take
 */
function pluginsChecking(ended: Promise<unknown>, limitMs: number) {
  const plugin = (name: string) => ({ plugin: defaultCatalog().plugins.find((candidate) => candidate.name === name)!,
    module: { doctorChecks: async () => { await ended; return CHECK_ROWS; } } as unknown as PluginModule });
  return { load: async () => ({ loaded: [], unbuilt: [plugin("linear"), plugin("github")], refusals: [] }), limitMs, version: "v0.0.0" };
}

const queue = hostShapedQueue();
const key = queue.entries.at(-1)!.ticket.key;
const state = { tickets: gate(), listings: 0 };
const beforeTickets = () => { state.listings += 1; return state.tickets.opened; };
const checks = gate();
const served = await serveBoard({ queue, beforeTickets, tickets: 120, plugins: pluginsChecking(checks.opened, LONGER_THAN_THE_GUARD_MS) });
const wire = await countingWire(served.socket);
const readOf = readerOf(served, wire.socket);

const pathsOf = (page: PageName): string[] => roundsOf(page, key).flat();
const reading = (paths: readonly string[]) => new Map(paths.map((path) => [path, readOf(path)]));
const assertAnswered = (page: PageName, paths: readonly string[], answers: readonly (readonly [number, unknown])[]): void =>
  assert.deepEqual(answers.map(([status], at) => `${paths[at]} ${status}`), paths.map((path) => `${path} 200`), `${page} reads`);

test("HEY-366: no read of a page waits for another: every read answers while the tracker is listing the tickets and the plugins' checks run", async () => {
  for (const page of PAGE_NAMES) await assertReadsBesideHeldTickets(page);
});

/**
 * Sends a page's reads while the tracker holds the tickets: all but the tickets answer, and the tickets' answers once they are listed.
 * @param page which page's reads
 */
async function assertReadsBesideHeldTickets(page: PageName): Promise<void> {
  state.tickets = gate();
  const held = reading(pathsOf(page).filter((path) => path === "/api/tickets"));
  await assertOthersAnswer(page);
  assertAnswered(page, held.keys().toArray(), await answersOf(held));
}

/**
 * Every read of the page but the tickets' answers; the tickets are listed once it has, or once it has failed to.
 * @param page which page's reads
 */
async function assertOthersAnswer(page: PageName): Promise<void> {
  const others = pathsOf(page).filter((path) => path !== "/api/tickets");
  try {
    assertAnswered(page, others, await answersOf(reading(others)));
  } finally {
    state.tickets.open();
  }
}

/**
 * The served board, closed when the scope that holds it ends.
 * @param served the board the test serves
 */
const disposable = <T extends Closable>(served: T): T & AsyncDisposable => Object.assign(served, { [Symbol.asyncDispose]: () => served.close() });

/**
 * A promise and the call that settles it.
 */
function gate(): Readonly<OpenGate> {
  const { promise: opened, resolve: open } = Promise.withResolvers<void>();
  return { opened, open };
}

async function costsOf(page: PageName): Promise<Cost[]> {
  const costs: Cost[] = [];
  for (const path of pathsOf(page)) costs.push(await costOf(path));
  return costs;
}

async function costOf(path: string): Promise<Cost> {
  const before = { requests: wire.requests(), received: wire.received(), listings: state.listings };
  const [[status, value]] = await answersOf(reading([path]));
  return { path, status, requests: wire.requests() - before.requests, listings: state.listings - before.listings, wireBytes: wire.received() - before.received, jsonBytes: Buffer.byteLength(JSON.stringify(value)) };
}

/**
 * What the reads answered, unless one of them never does.
 * @param reads each read under way, by its path
 */
async function answersOf<T>(reads: ReadonlyMap<string, Promise<T>>): Promise<T[]> {
  const waiting = new Set(reads.keys());
  const tracked = [...reads].map(async ([path, read]) => {
    try {
      return await read;
    } finally {
      waiting.delete(path);
    }
  });
  let timer: NodeJS.Timeout | undefined;
  const guard = new Promise<never>((_, fail) => {
    timer = setTimeout(() => fail(new Error(`still waiting after ${HANG_GUARD_MS / 1000} s: ${[...waiting].join(", ")}`)), HANG_GUARD_MS);
  });
  try {
    return await Promise.race([Promise.all(tracked), guard]);
  } finally {
    clearTimeout(timer);
  }
}

const sum = (costs: readonly Cost[], of: "wireBytes" | "jsonBytes"): number => costs.reduce((total, cost) => total + cost[of], 0);
const listed = (costs: readonly Cost[]): string => costs.map(({ path, wireBytes, jsonBytes }) => `${path} ${wireBytes} on the wire, ${jsonBytes} of JSON`).join("; ");

/**
 * One page's reads: each is one request answered 200 that asks the tracker for the tickets once at most, its bytes are under the page's ceilings, and its first load over the link is under the budget.
 * @param page which page was read
 * @param costs what each of its reads cost
 */
function assertPageDraws(page: PageName, costs: readonly Cost[]): void {
  assert.deepEqual(costs.map(({ path, status, requests }) => `${path} ${status} in ${requests}`), costs.map(({ path }) => `${path} 200 in 1`), `${page} reads, and the requests each took`);
  assert.deepEqual(costs.filter((cost) => cost.listings > 1).map((cost) => `${cost.path} lists the tickets ${cost.listings} times`), [], `${page}: the time is computed for one listing`);
  const wireBytes = sum(costs, "wireBytes");
  const ceiling = PAGE_READS[page];
  const over = [{ of: "JSON", bytes: sum(costs, "jsonBytes"), most: ceiling.jsonBytes }, { of: "the wire", bytes: wireBytes, most: ceiling.wireBytes }].filter(({ bytes, most }) => bytes >= most);
  assert.deepEqual(over.map(({ of, bytes, most }) => `${bytes} bytes of ${of}, over ${most}`), [], `${page}: ${listed(costs)}`);
  const time = drawTime(roundsOf(page, key), wireBytes);
  assert.ok(time.total < DRAW_BUDGET_MS,
    `${page}: a first load takes ${Math.round(time.total)} ms, over ${DRAW_BUDGET_MS} ms: tunnel ${time.tunnel} + round trips ${time.roundTrips} + tracker ${time.tracker} + transfer ${Math.round(time.transfer)}`);
}

test("HEY-366: every page draws within 1 s over SSH, computed from its rounds of reads and the bytes they send", async () => {
  state.tickets.open();
  checks.open();
  await answersOf(new Map([["/api/plugins", checkedAnswer(readOf)]]));
  for (const page of PAGE_NAMES) assertPageDraws(page, await costsOf(page));
  const [[, answer]] = await answersOf(reading(["/api/queue"]));
  const queueBytes = Buffer.byteLength(JSON.stringify(answer));
  const fullBytes = JSON.stringify(queue).length;
  assert.ok(queueBytes < fullBytes / 3, `the queue read is ${queueBytes} bytes of JSON for a queue of ${fullBytes}`);
});

test("A11-270: a check that never ends or takes longer than its limit is shown as timed out, and the read still answers at once", async () => {
  const served = await serveBoard({ queue, plugins: pluginsChecking(new Promise(() => undefined), CHECK_LIMIT_MS) });
  await using limited = disposable(served);
  await assertChecksTimedOut(readerOf(limited, limited.socket));
});

/**
 * The plugins, once their checks have been held, show both as timed out.
 * @param read the reads of the instance
 */
async function assertChecksTimedOut(read: ReturnType<typeof readerOf>): Promise<void> {
  const [[, first]] = await answersOf(new Map([["/api/plugins", read("/api/plugins")]]));
  assert.equal((first as PluginsAnswer).checkedAt, null, "the first read answered without waiting for the checks");
  const [[status, answer]] = await answersOf(new Map([["/api/plugins", checkedAnswer(read)]]));
  assert.equal(status, 200);
  const rows = (answer as PluginsAnswer).concerns.flatMap(({ plugins }) => plugins).flatMap(({ name, checks: found }) => found.filter(({ ok }) => !ok).map(({ detail }) => [name, detail]));
  assert.deepEqual(rows.filter(([name]) => name === "linear" || name === "github"), [
    ["linear", `its checks did not finish within ${CHECK_LIMIT_MS / 1000} seconds`], ["github", `its checks did not finish within ${CHECK_LIMIT_MS / 1000} seconds`]]);
}

/**
 * The plugins as read once their checks have been held.
 * @param read the reads of the instance
 */
async function checkedAnswer(read: ReturnType<typeof readerOf>) {
  let answered = await read("/api/plugins");
  while (answered[0] === 200 && (answered[1] as PluginsAnswer).checkedAt === null) {
    await new Promise((next) => setTimeout(next, 50));
    answered = await read("/api/plugins");
  }
  return answered;
}

/**
 * Reads of an instance through the page's proxy over an SSH connection, whose tunnel's far end is `socket`.
 * @param served the board at the far end
 * @param socket the socket that leads to it
 */
function readerOf(served: Served, socket: string) {
  const target: Target = { key: served.key, host: served.host, address: { socket }, terminal: () => null };
  const reach = async () => target;
  const connections = { get: (name: string) => (name === PERSONAL.name ? PERSONAL : undefined), reach, restart: reach, answered: () => {}, forget: () => {}, close: () => {} } as unknown as Connections;
  return (path: string) => proxy(connections, PERSONAL.name, { request: { method: "GET", path, body: null }, forward: httpForward });
}

after(async () => {
  checks.open();
  await wire.close();
  await served.close();
});
