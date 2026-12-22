/**
 * Split out of `src/ticket-mode/server.test.ts` so the test file and its support stay within 500 lines (max-lines burndown).
 * Moved: Acted, DECIDING, FRESH_BLOCKS, HOLDS, KEY, LOOPBACK_TERMINAL, PluginsView, READY_PR, WRITER, actOn, board, byProject, creating, entryOf, epicBoard, exposureOf, filedBy, freePort, inProgress, keyed, listedTickets, onDemand, opened, overHttp, placedBy, planningBoard, pluginsBoard, queueFinished, queueNbf1, readPlugins, refusalOf, saidBy, saidWhileRunning, scheduledWith, tailnetTerminalOf, terminalOf, ticket, trackerClaimedBy, twoPages, writerBoard.
 */
// @ts-check

import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpDir } from "../lib/tmp-fixture.ts";
import { parseTicketSettings } from "./settings.ts";
import { respond as respondQueued } from "./queue/queue-transitions.ts";
import {
  remove as removeQueued, retry as retryQueued,
} from "./queue/queue-entries-and-outcomes.ts";
import { retryRefusal } from "./queue/queue-retry-refusal.ts";
import { createBoard, startFeedbackSweeps, type BoardDeps } from "./server.ts";
import type { Outcome } from "./queue/queue-entries-and-outcomes.ts";
import type { Ticket, TicketSource } from "./source.ts";
import { createFakeExposure } from "../plugins/fakes/exposure.ts";
import { createFakeTracker } from "../plugins/fakes/tracker.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";

export const ticket = (key: string, title = key) => ({ key, title, description: "", url: "", branch: key.toLowerCase(), status: "Backlog", statusOrder: 0, team: "NBF", project: null, priority: 0 }) as Ticket;

export const KEY = "a".repeat(48);

export /** Queues NBF-1 on board `served`, then sets its run finished with `outcome`. */
async function queueFinished(served: ReturnType<typeof board>, outcome: Outcome): Promise<void> {
  await served.api("GET", "/api/tickets", {});
  await served.api("POST", "/api/queue", { keys: ["NBF-1"], model: "sonnet", effort: "high" });
  // The pull requests read as ready to merge at their head: a reviewed outcome alone does not make a run Ready to merge (A11-179).
  const pullHeads = Object.fromEntries(("prs" in outcome ? outcome.prs : []).map(({ url }) => [url, { head: "h1", approved: true, review: "approved" as const, red: [], pending: [] }]));
  served.store.set({ ...served.store.get(), entries: served.store.get().entries.map((e) => ({ ...e, phase: "finished" as const, outcome, pullHeads })) });
}

export function board(port = 4747, ticketSettings: Record<string, unknown> = {}, extra: Partial<BoardDeps> = {}, tracker?: TicketSource) {
  const dir = tmpDir("ticket-server-");
  const settings = parseTicketSettings({ clones: { "nbl-ui-netbox": "/r/netbox", "platform-monorepo": "/r/pm" }, stateDir: dir, tickets: { port, ...ticketSettings } });
  const source: TicketSource = tracker ?? createFakeTracker([ticket("NBF-1"), ticket("NBF-2"), { ...ticket("VE-9"), statusType: "completed" }]);
  const ticks: string[] = [];
  const held: { now: { name: string; reason: string; since: number } | null } = { now: null };
  const pool = {
    held: () => held.now,
    tick: async () => { ticks.push("tick"); }, stop: (key: string) => { ticks.push(`stop ${key}`); }, close: async (key: string) => { ticks.push(`close ${key}`); },
    dismiss: async (key: string) => { ticks.push(`dismiss ${key}`); },
    applyEdit: async (key: string) => { ticks.push(`apply-edit ${key}`); },
    discardEdit: (key: string) => { ticks.push(`discard-edit ${key}`); },
    // The pool takes Respond, closing a parked run's workspace first: here only the queue's part, which can refuse.
    respond: async (key: string) => { ticks.push(`respond ${key}`); made.store.set(respondQueued(made.store.get(), key, 7)); },
    stopWriterRun: (id: string) => { ticks.push(`stop-writer ${id}`); },
    // The pool takes Retry (A11-355), and refuses, naming why, a run that cannot be retried: here the queue's part, which says why.
    retry: async (key: string) => {
      ticks.push(`retry ${key}`);
      const run = made.store.get().entries.find((e) => e.ticket.key === key);
      const refusal = run === undefined ? `${key} is not on the board` : retryRefusal(run);
      if (refusal !== null) throw new Error(`${refusal}, so it was not retried`);
      made.store.set(retryQueued(made.store.get(), key, 7));
    },
    // The pool takes a queued run off, after putting its ticket back: here only the queue's part, which the board's store is asked for.
    remove: async (key: string) => { ticks.push(`remove ${key}`); made.store.set(removeQueued(made.store.get(), key)); },
    reconcile: async () => {}, ensureSession: async () => {}, refreshTracker: async () => {}, watchFeedback: () => {}, releaseReviewers: () => {}, retargetStacked: () => {}, rebaseStacked: async () => {}, reviewNewHeads: () => {},
  };
  const made = createBoard({ settings, source, codeHost: createFakeCodeHost(), key: KEY, queuePath: join(dir, "queue.json"), choicePath: join(dir, "choice.json"), pool, now: () => 7, ...extra });
  return { ...made, ticks, dir, settings, hold: (now: typeof held.now) => { held.now = now; } };
}

export /** A board whose machine plans, over a tracker that takes plans: NBF-1 has a plan of its own and NBF-2 has none. */
function planningBoard(attachPlan: TicketSource["attachPlan"] | null = async () => null, run = "plan {key} into {dir}") {
  const dir = tmpDir("ticket-server-planning-");
  const settings = parseTicketSettings({ clones: { "nbl-ui-netbox": "/r/netbox" }, stateDir: dir,
    tickets: { plan: "-plan-[^/]*\\.md$", planner: { run, state: "Planned" } } });
  const planned = { ...ticket("NBF-1"), uploads: ["NBF-1-0001-plan-x.md"] };
  const source: TicketSource = { assigned: async () => [planned, ticket("NBF-2"), ticket("NBF-3")], read: async () => null, download: async () => [], ...(attachPlan ? { attachPlan } : {}) };
  const pool = { tick: async () => {}, reviewNewHeads: () => {}, stopWriterRun: () => {}, stop: () => {}, close: async () => {}, dismiss: async () => {}, remove: async () => {}, reconcile: async () => {}, ensureSession: async () => {}, refreshTracker: async () => {}, watchFeedback: () => {}, releaseReviewers: () => {}, retargetStacked: () => {}, rebaseStacked: async () => {}, applyEdit: async () => {}, discardEdit: () => {}, respond: async () => {} };
  return createBoard({ settings, source, codeHost: createFakeCodeHost(), key: KEY, queuePath: join(dir, "queue.json"), choicePath: join(dir, "choice.json"), pool, now: () => 7 });
}

export /** A tracker of the tickets given, with another instance's claim (`desk.99999999`) on each key `claimed` names. */
function trackerClaimedBy(claimed: readonly string[], tickets: readonly Ticket[]) {
  const tracker = createFakeTracker(tickets);
  for (const key of claimed) tracker.setClaimant(key, "desk.99999999");
  return tracker;
}

export /** Queues NBF-1 on board `served`: the answer's status, and its refusal's sentence, when it has one. */
async function queueNbf1(served: ReturnType<typeof board>): Promise<[number, string | undefined]> {
  const [status, answer] = await served.api("POST", "/api/queue", { keys: ["NBF-1"], model: "sonnet", effort: "high" }) as [number, any];
  return [status, answer.error];
}

export /** The tickets the page lists on board `served`, each with `taken` where another instance holds it. */
async function listedTickets(served: ReturnType<typeof board>): Promise<any[]> {
  const [, listed] = await served.api("GET", "/api/tickets", {}) as [number, any[]];
  return listed;
}

export const inProgress = (key: string) => ({ ...ticket(key), status: "In Progress", statusType: "started" }) as Ticket;

export const READY_PR = { repo: "app", url: "https://github.com/x/app/pull/1" };

export /** A board listening on a free port on 127.0.0.1, for `run`, then closed. */
async function overHttp(run: (base: string) => Promise<void>, extra: Partial<BoardDeps> = {}) {
  const port = await freePort();
  const served = board(port, {}, extra);
  const server = createServer((req, res) => { void served.handle(req, res); });
  await new Promise<void>((done) => server.listen(port, "127.0.0.1", done));
  try {
    await run(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((done) => server.close(() => done()));
  }
}

export /** A port on 127.0.0.1 that nothing listens on: one a probe server had, and gave back. */
async function freePort(): Promise<number> {
  const probe: Server = createServer();
  await new Promise<void>((done) => probe.listen(0, "127.0.0.1", done));
  const port = (probe.address() as { port: number }).port;
  await new Promise<void>((done) => probe.close(() => done()));
  return port;
}

export const keyed = { "x-ticket-token": KEY };

export /** A board over a tracker with an epic, A11-24, whose open sub-issues are A11-27, A11-25 and A11-26, and an epic of epics, A11-40. */
function epicBoard(blockers: TicketSource["blockers"] | null) {
  const reads: string[] = [];
  const tickets = new Map<string, Ticket>([
    ["A11-24", { ...ticket("A11-24"), children: ["A11-27", "A11-25", "A11-26"] }],
    ["A11-25", ticket("A11-25")], ["A11-26", ticket("A11-26")], ["A11-27", ticket("A11-27")],
    ["A11-30", { ...ticket("A11-30"), children: [] }],
    ["A11-40", { ...ticket("A11-40"), children: ["A11-24", "A11-41"] }], ["A11-41", ticket("A11-41")],
  ]);
  const source: TicketSource = {
    assigned: async () => [tickets.get("A11-24")!, tickets.get("A11-25")!, tickets.get("A11-30")!],
    read: async (key) => { reads.push(key); return tickets.get(key) ?? null; },
    download: async () => [],
    ...(blockers ? { blockers } : {}),
  };
  return { ...board(4747, {}, { source }), reads };
}

export const LOOPBACK_TERMINAL = "http://127.0.0.1:7318/?ws={workspace}&pane={pane}&view=terminal";

export const tailnetTerminalOf = (port: number) => `https://agents.tail1234.ts.net:${port}/?ws={workspace}&pane={pane}&view=terminal`;

export const terminalOf = async (b: ReturnType<typeof board>) => ((await b.api("GET", "/api/config", {}))[1] as { terminal: string | null }).terminal;

export /** The exposure the board is given (A11-162): a named one serves the page and the terminal on ports of its own; the default fake serves nothing. */
const exposureOf = (name: string | null, ports?: { ui: number; terminal: number }) => ({ exposure: createFakeExposure(name, ports) });

export const WRITER = { writer: { run: "Run the a11ign:create-ticket skill for this request: {request}, in {dir}." }, terminal: "http://127.0.0.1:7318/?ws={workspace}&pane={pane}&view=terminal" };

export /** The writer's board, on a tracker that holds the tickets its runs file. */
function writerBoard() {
  return board(4747, WRITER, {}, creating());
}

export /** A tracker that answers reads: it holds NBF-1, A11-12 and the tickets a run files. */
function creating(): TicketSource {
  return {
    assigned: async () => [ticket("NBF-1")],
    read: async (key) => (key === "NBF-1" || key === "A11-12" || key.startsWith("NBF-10") ? { ...ticket(key), team: key.split("-")[0] } as Ticket : null),
    download: async () => [],
  };
}

export /** The writer run `w7`, as the pool leaves it once its agent has filed the tickets its outcome names: finished, with each ticket shown (A11-135). */
function filedBy(b: ReturnType<typeof board>, tickets: readonly { key: string; url: string | null; inPick: boolean }[]) {
  b.store.set({ ...b.store.get(), writers: b.store.get().writers!.map((run) => ({ ...run, phase: "finished" as const, finishedAt: 4, tickets })) });
}

export /** The placement and form of the one run a body queued, as `/api/writer` shows them. */
async function placedBy(body: Record<string, unknown>): Promise<{ placement: string; form: unknown; mode: string }> {
  const served = board(4747, WRITER, {}, creating());
  const [status, writers] = await served.api("POST", "/api/writer", { request: "Show requests", ...body }) as [number, any];
  assert.equal(status, 200);
  const [run] = writers.runs;
  return { placement: run.placement, form: run.form, mode: run.mode };
}

export // A board whose list is the key's own reads the rest one scope at a time (the key's workspace holds thousands of open tickets, past what one answer carries).
const HOLDS = { people: [{ id: "dan", name: "Dan Beck", count: 1 }, { id: "ana", name: "Ana Ruiz", count: 2 }], unassigned: 3, total: 6 };

export const onDemand = (over: Partial<TicketSource> = {}): TicketSource => ({
  assigned: async () => [ticket("NBF-1")], read: async () => null, download: async () => [], people: async () => HOLDS,
  scoped: async (scope, after) => ({ tickets: [ticket(`${scope}-${after ?? "first"}`)], next: after === null ? "c1" : null }), ...over,
});

export /** The status, keys and next cursor of the first page of `/api/tickets?<list>`, and the keys and next cursor of the page after `c1`. */
async function twoPages(served: ReturnType<typeof board>, list: string): Promise<unknown[]> {
  const [status, page] = await served.api("GET", "/api/tickets", {}, new URLSearchParams(list)) as [number, any];
  const [, after] = await served.api("GET", "/api/tickets", {}, new URLSearchParams(`${list}&after=c1`)) as [number, any];
  return [status, page.tickets.map((t: any) => t.key), page.next, after.tickets.map((t: any) => t.key), after.next];
}

export /** A source that reads a project at a time and searches (A11-378), beside the scopes it could read too. */
const byProject = (over: Partial<TicketSource> = {}): TicketSource => onDemand({
  projects: async () => [{ id: "p-web", name: "web" }],
  projectPage: async (project, after) => ({ tickets: [ticket(`${project}-${after ?? "first"}`)], next: after === null ? "c1" : null }),
  search: async (text) => [ticket(`found-${text}`)],
  ...over,
});

export /** A ticket the tracker holds with an open decision in its Acceptance: it is queued like any other, and its planner settles it (A11-257, which replaced A11-134's hold). */
const DECIDING = { ...ticket("A11-50"), description: "## Acceptance\n\n- Decide whether the list sorts.\n" } as Ticket;

export type PluginsView = Awaited<ReturnType<import("./plugins-api.ts").PluginsApi["read"]>>;

export type Acted = { said: string; changed: boolean; inForce: string[] };

export const FRESH_BLOCKS = { tracker: { provider: "linear", enabled: true }, codeHost: { provider: "github", enabled: true }, exposure: { provider: "tailscale", port: 5000 } };

export /** What the page reads of the plugins, and what it sends an action. */
const readPlugins = async (b: ReturnType<typeof pluginsBoard>) => (await b.api("GET", "/api/plugins", {}) as [number, PluginsView])[1];

export /** A board over a scratch host file, with the plugins' seam replaced so no plugin module is imported and no program runs. */
function pluginsBoard(providers: Record<string, unknown>) {
  const dir = tmpDir("ticket-server-plugins-");
  const hostPath = join(dir, "host.json");
  const text = (blocks: Record<string, unknown>) => `${JSON.stringify({ clones: { "nbl-ui-netbox": "/r/netbox" }, stateDir: dir, tickets: { providers: blocks } }, null, 2)}\n`;
  writeFileSync(hostPath, text(providers));
  const released: string[] = [];
  const plugins = {
    load: async () => ({ loaded: [], unbuilt: [], refusals: [] }),
    messaging: { state: async () => ({ provider: null, why: "this machine declares no project, so messaging is not configured" }) as const, checks: async () => [] },
    version: "v1.2.3",
    outgoing: async (plugin: { name: string }) => ({ machineName: null, release: () => { released.push(plugin.name); return { ok: true, detail: "" }; } }),
  };
  return { ...board(4747, {}, { hostPath, plugins }), hostPath, released, text, plugins };
}

export const actOn = async <T = Acted>(b: ReturnType<typeof pluginsBoard>, body: Record<string, unknown>) => await b.api("POST", "/api/plugins/action", body) as [number, T];

export /** What an action the instance refuses answers: a 400, and the sentence. */
async function refusalOf(served: ReturnType<typeof pluginsBoard>, body: Record<string, unknown>): Promise<string> {
  const [status, answer] = await actOn<{ error: string }>(served, body);
  assert.equal(status, 400);
  return answer.error;
}

export /** What an action the instance carries out says it did: a 200, and the sentence. */
async function saidBy(served: ReturnType<typeof pluginsBoard>, body: Record<string, unknown>): Promise<string> {
  const [status, done] = await actOn(served, body);
  assert.equal(status, 200);
  return done.said;
}

export /** A board over the fresh blocks, with the plugins read once and the base of the host file the page would send back. */
async function opened() {
  const served = pluginsBoard(FRESH_BLOCKS);
  const view = await readPlugins(served);
  return { served, view, base: view.bases["host.json"] };
}

export const entryOf = (view: PluginsView, name: string) => view.concerns.flatMap((concern) => concern.plugins).find((plugin) => plugin.name === name)!;

export /** The sweeps `startFeedbackSweeps` schedules over an idle pool and the board's own sweeps `board`, in order. */
function scheduledWith(board: Parameters<typeof startFeedbackSweeps>[2]): { run: () => void; ms: number }[] {
  const pool = { watchFeedback: () => {}, releaseReviewers: () => {}, retargetStacked: () => {}, rebaseStacked: async () => {}, reviewNewHeads: () => {} };
  const scheduled: { run: () => void; ms: number }[] = [];
  startFeedbackSweeps(pool, (run, ms) => { scheduled.push({ run, ms }); }, board);
  return scheduled;
}

export /** What the server writes to stderr while a scheduled sweep runs and settles. */
async function saidWhileRunning(run: () => void): Promise<string[]> {
  const stderr = process.stderr.write;
  const said: string[] = [];
  process.stderr.write = ((line: string) => { said.push(line); return true; }) as typeof process.stderr.write;
  try {
    run();
    await new Promise((resolve) => setImmediate(resolve));
  } finally {
    process.stderr.write = stderr;
  }
  return said;
}
