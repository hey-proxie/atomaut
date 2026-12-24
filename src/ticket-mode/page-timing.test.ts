// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a board over a stub pool, a fake tracker and a plugins seam, served on a Unix socket in a temporary directory and reached through the page's proxy as an SSH connection is
import { after, test } from "node:test";
import assert from "node:assert/strict";
import type { Connection, Connections, Target } from "./remote-access/connections.ts";
import { PAGES, percentile, runPage, timePages, type ReadOf } from "../../scripts/page-timing.ts";
import type { PluginModule } from "../plugins/manifest.ts";
import { defaultCatalog } from "../plugins/registry.ts";
import { httpForward, proxy } from "./remote-access/remote-proxy.ts";
import { hostShapedQueue, serveBoard } from "./queue-view/queue-view-fixture.ts";
import type { PluginsAnswer } from "./plugin-settings/plugins-api.ts";

const RUNS = 20;
const BUDGET_MS = 1000;
const PLUGINS_MS = 300;
const CHECK_LIMIT_MS = 1500;
const OPENING_MS = 150;
const TRACKER_MS = 600;
const PERSONAL: Connection = { name: "personal", kind: "ssh", ssh: "agents", agentOrg: "agent-org" };

/**
 * A plugin whose checks take `ms` to answer, or never do (an infinite `ms`).
 * @param name the name of the plugin in the catalog
 * @param ms how long its checks take to answer, in milliseconds; infinite for never
 */
const plugin = (name: string, ms: number) => ({ plugin: defaultCatalog().plugins.find((candidate) => candidate.name === name)!,
  module: { doctorChecks: () => (ms === Number.POSITIVE_INFINITY ? new Promise(() => undefined) : new Promise((done) => { setTimeout(done, ms, []).unref(); })) } as unknown as PluginModule });

/**
 * One page's timed reads: every read answered 200, every run was timed, and the p95 and the first load are under the budget.
 * @param page the page's name
 * @param times how long each run took, in milliseconds, in the order the runs happened
 * @param failed the reads that did not answer 200
 */
function assertPageDraws(page: string, times: readonly number[], failed: ReadonlySet<string>): void {
  assert.deepEqual([...failed], [], `${page} reads that did not answer 200`);
  assert.equal(times.length, RUNS);
  const p95 = percentile([...times].sort((a, b) => a - b), 95);
  assert.ok(p95 < BUDGET_MS, `${page}: p95 ${Math.round(p95)} ms, first load ${Math.round(times[0])} ms, over ${BUDGET_MS} ms`);
  assert.ok(times[0] < BUDGET_MS, `${page}: the first load, which opens the tunnel, took ${Math.round(times[0])} ms`);
}

/**
 * An SSH connection whose tunnel takes `OPENING_MS` to open the first time it is reached, and whose far end is `target`.
 * @param target where the tunnel's far end leads
 */
function tunnelTo(target: Target): Connections {
  let opened: Promise<Target> | null = null;
  const reach = () => (opened ??= new Promise((done) => { setTimeout(done, OPENING_MS, target); }));
  return { get: (name: string) => (name === PERSONAL.name ? PERSONAL : undefined), reach, restart: reach, answered: () => {}, forget: () => {}, close: () => {} } as unknown as Connections;
}

const queue = hostShapedQueue();
const key = queue.entries.at(-1)!.ticket.key;
const served = await serveBoard({ queue, ticketsMs: TRACKER_MS, tickets: 120, plugins: {
  load: async () => ({ loaded: [], unbuilt: [plugin("linear", 5_000), plugin("github", Number.POSITIVE_INFINITY)], refusals: [] }), limitMs: CHECK_LIMIT_MS } });
const connections = tunnelTo({ key: served.key, host: served.host, address: { socket: served.socket }, terminal: () => null });
const readOf: ReadOf = (path) => proxy(connections, PERSONAL.name, { request: { method: "GET", path, body: null }, forward: httpForward });
const pluginsReads: number[] = [];
const timedReads: ReadOf = async (path) => {
  const started = performance.now();
  const answered = await readOf(path);
  if (path === "/api/plugins") pluginsReads.push(performance.now() - started);
  return answered;
};

test("A11-270: every page draws within 1 s at p95 on a first load over SSH, the plugins answer within 300 ms, and every read answers", async () => {
  const timing = await timePages(timedReads, RUNS, { ...PAGES, Run: runPage(key) });
  for (const [page, { times, failed }] of Object.entries(timing.pages)) assertPageDraws(page, times, failed);
  assert.ok(pluginsReads.length >= RUNS, "the plugins were read on every run of the pages that read them");
  const slowest = Math.max(...pluginsReads);
  assert.ok(slowest < PLUGINS_MS + OPENING_MS, `the slowest plugins read took ${Math.round(slowest)} ms with checks that take 5 s and never end (the first includes the tunnel's ${OPENING_MS} ms)`);
  const queueBytes = timing.sizes.get("/api/queue") ?? Number.POSITIVE_INFINITY;
  const fullBytes = JSON.stringify(queue).length;
  assert.ok(queueBytes < fullBytes / 3, `the queue read is ${queueBytes} bytes of JSON for a queue of ${fullBytes}`);
});

test("A11-270: a check that never ends or takes longer than its limit is shown as timed out, and the read still answers at once", async () => {
  const [status, answer] = await readOf("/api/plugins");
  assert.equal(status, 200);
  const checks = (answer as PluginsAnswer).concerns.flatMap(({ plugins }) => plugins).flatMap(({ name, checks: rows }) => rows.filter(({ ok }) => !ok).map(({ detail }) => [name, detail]));
  assert.deepEqual(checks.filter(([name]) => name === "linear" || name === "github"), [
    ["linear", `its checks did not finish within ${CHECK_LIMIT_MS / 1000} seconds`], ["github", `its checks did not finish within ${CHECK_LIMIT_MS / 1000} seconds`]]);
  assert.equal((answer as PluginsAnswer).checkedAt === null, false);
});

after(() => served.close());
