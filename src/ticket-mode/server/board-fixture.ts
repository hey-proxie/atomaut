/**
 * The board the ticket-mode server tests build over fakes, and the HTTP helpers they share.
 */
import { createServer, type Server } from "node:http";
import { join } from "node:path";

import { present } from "../../lib/present.ts";
import { beforeRemoval, temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeTracker } from "../../plugins/fakes/tracker.ts";
import { retry as retryQueued } from "../queue/person-actions/queue-retry.ts";
import { retryRefusal } from "../queue/person-actions/queue-retry-refusal.ts";
import type { Outcome } from "../queue/queue-entries-and-outcomes.ts";
import { remove as removeQueued } from "../queue/queue-entries-and-outcomes.ts";
import { respond as respondQueued } from "../queue/queue-transitions.ts";
import { createBoard } from "../server.ts";
import { parseTicketSettings } from "../settings/settings-parse.ts";
import type { AsyncStep, BoardFixtureOptions, DismissAsked, HttpCheck, ListeningAddress, PoolHold, PoolState, SyncStep } from "./board-fixture.types.ts";

export const ticket = (key: string, title = key) => ({ key, title, description: "", url: "", branch: key.toLowerCase(), status: "Backlog", statusOrder: 0, team: "NBF", project: null, priority: 0 }) as Ticket;
export const KEY = "a".repeat(48);

/**
 * Queues NBF-1 on board `served`, then sets its run finished with `outcome`.
 * Its pull requests read as ready to merge at their head, since a reviewed outcome alone does not make a run Ready to merge.
 */
export async function queueFinished(served: ReturnType<typeof board>, outcome: Outcome): Promise<void> {
  await served.api("GET", "/api/tickets", { body: {} });
  await served.api("POST", "/api/queue", { body: { keys: ["NBF-1"], model: "sonnet", effort: "high" } });
  const pullHeads = Object.fromEntries(("prs" in outcome ? outcome.prs : []).map(({ url }) => [url, { head: "h1", approved: true, review: "approved" as const, red: [], pending: [] }]));
  served.store.set({ ...served.store.get(), entries: served.store.get().entries.map((entry) => ({ ...entry, phase: "finished" as const, outcome, pullHeads })) });
}

/**
 * The pool refuses to retry a run that still holds its workspace, because its agent may still be answered, until Close has ended it.
 * What the queue still has to save is saved before the test's folder goes: a save by timer after that would make the folder again and leave it.
 * @param options the board's settings, all of them optional
 * @param options.port the port the board listens on
 * @param options.ticketSettings the tickets block of the host file, beside the defaults
 * @param options.extra the board's dependencies, beside the fakes
 * @param options.tracker the tracker the board reads, or the fake of three tickets
 */
export function board(options: BoardFixtureOptions = {}) {
  const { port = 4747, ticketSettings = {}, extra = {}, tracker } = options;
  const directory = temporaryDirectory("ticket-server-");
  const settings = parseTicketSettings({ clones: { "nbl-ui-netbox": "/r/netbox", "platform-monorepo": "/r/pm" }, stateDir: directory, tickets: { port, ...ticketSettings } });
  const source: TicketSource = tracker ?? createFakeTracker([ticket("NBF-1"), ticket("NBF-2"), { ...ticket("VE-9"), statusType: "completed" }]);
  const [ticks, held]: [string[], PoolHold] = [[], { now: null }];
  const state: PoolState = { ticks, held, made: () => made };
  const pool = { ...runPool(state), retry: (key: string) => retryRun(state, key), ...quietPool() };
  const made = createBoard({ settings, source, codeHost: createFakeCodeHost(), key: KEY, queuePath: join(directory, "queue.json"), choicePath: join(directory, "choice.json"), pool, now: () => 7, ...extra });
  beforeRemoval(async () => { made.store.flush(); });
  return { ...made, ticks, dir: directory, settings, hold: (now: typeof held.now) => { held.now = now; } };
}

function runPool({ ticks, held, made }: PoolState) {
  return {
    held: () => held.now,
    tick: async () => { ticks.push("tick"); }, stop: (key: string) => { ticks.push(`stop ${key}`); }, close: async (key: string) => { ticks.push(`close ${key}`); },
    dismiss: async (key: string, how?: DismissAsked) => { ticks.push(how?.refuseOpenPull === true ? `dismiss ${key}, refusing an open pull request` : `dismiss ${key}`); },
    applyEdit: async (key: string) => { ticks.push(`apply-edit ${key}`); },
    discardEdit: (key: string) => { ticks.push(`discard-edit ${key}`); },
    respond: async (key: string) => { ticks.push(`respond ${key}`); made().store.set(respondQueued(made().store.get(), key, { now: 7 })); },
    stopWriterRun: (id: string) => { ticks.push(`stop-writer ${id}`); },
    remove: async (key: string) => { ticks.push(`remove ${key}`); made().store.set(removeQueued(made().store.get(), key)); },
  };
}

async function retryRun({ ticks, made }: PoolState, key: string): Promise<undefined> {
  ticks.push(`retry ${key}`);
  const run = made().store.get().entries.find((entry) => entry.ticket.key === key);
  const refusal = run === undefined ? `${key} is not on the board` : retryRefusal(run);
  if (refusal !== null) throw new Error(`${refusal}, so it was not retried`);
  made().store.set(retryQueued(made().store.get(), key, { now: 7 }));
}

function quietPool() {
  return {
    reconcile: async () => {}, ensureSession: async () => {}, refreshTracker: async () => {}, watchFeedback: () => {}, releaseReviewers: () => {}, retargetStacked: () => {}, rebaseStacked: async () => {}, reviewNewHeads: () => {},
  };
}

/**
 * A board whose machine plans, over a tracker that takes plans: NBF-1 has a plan of its own and NBF-2 has none.
 * @param attachPlan the tracker's attachPlan, or null for a tracker that cannot take a plan
 * @param run the planner's command, naming {key} or {keys}, and {dir}
 */
export function planningBoard(attachPlan: TicketSource["attachPlan"] | null = async () => null, run = "plan {key} into {dir}") {
  const directory = temporaryDirectory("ticket-server-planning-");
  const settings = parseTicketSettings({ clones: { "nbl-ui-netbox": "/r/netbox" }, stateDir: directory,
    tickets: { plan: String.raw`-plan-[^/]*\.md$`, planner: { run, state: "Planned" } } });
  const planned = { ...ticket("NBF-1"), uploads: ["NBF-1-0001-plan-x.md"] };
  const source: TicketSource = { assigned: async () => [planned, ticket("NBF-2"), ticket("NBF-3")], read: async () => null, download: async () => [], ...(attachPlan && { attachPlan }) };
  const pool = { tick: async () => {}, reviewNewHeads: () => {}, stopWriterRun: () => {}, stop: () => {}, close: async () => {}, dismiss: async () => {}, remove: async () => {}, reconcile: async () => {}, ensureSession: async () => {}, refreshTracker: async () => {}, watchFeedback: () => {}, releaseReviewers: () => {}, retargetStacked: () => {}, rebaseStacked: async () => {}, applyEdit: async () => {}, discardEdit: () => {}, respond: async () => {} };
  return createBoard({ settings, source, codeHost: createFakeCodeHost(), key: KEY, queuePath: join(directory, "queue.json"), choicePath: join(directory, "choice.json"), pool, now: () => 7 });
}

/**
 * A tracker of the tickets given, with another instance's claim (`desk.99999999`) on each key `claimed` names.
 * @param claimed the keys another instance holds
 * @param tickets the tickets the tracker holds
 */
export function trackerClaimedBy(claimed: readonly string[], tickets: readonly Ticket[]) {
  const tracker = createFakeTracker(tickets);
  for (const key of claimed) tracker.setClaimant(key, "desk.99999999");
  return tracker;
}

export const inProgress = (key: string) => ({ ...ticket(key), status: "In Progress", statusType: "started" }) as Ticket;

/**
 * A board listening on a free port on 127.0.0.1, for `run`, then closed.
 * @param run the check, given the base address of the board
 * @param extra the board's dependencies, beside its defaults
 */
export async function overHttp(run: HttpCheck, extra: BoardFixtureOptions["extra"] = {}) {
  const port = await freePort();
  const served = board({ port, ticketSettings: {}, extra });
  const server = await listenOn(served, port);
  try {
    await run(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((done) => server.close(() => done()));
  }
}

async function listenOn(served: ReturnType<typeof board>, port: number): Promise<Server> {
  const server = createServer((request, response) => { void served.handle(request, response); });
  await new Promise<void>((done) => server.listen(port, "127.0.0.1", done));
  return server;
}

/** A port on 127.0.0.1 that nothing listens on: one a probe server had, and gave back. */
async function freePort(): Promise<number> {
  const probe: Server = createServer();
  await new Promise<void>((done) => probe.listen(0, "127.0.0.1", done));
  const port = (probe.address() as ListeningAddress).port;
  await new Promise<void>((done) => probe.close(() => done()));
  return port;
}

export const keyed = { "x-ticket-token": KEY };

/**
 * A board over a tracker with an epic, A11-24, whose open sub-issues are A11-27, A11-25 and A11-26, and an epic of epics, A11-40.
 * @param blockers the tracker's blockers read, or null for a tracker that has none
 */
export function epicBoard(blockers: TicketSource["blockers"] | null) {
  const reads: string[] = [];
  const tickets = epicTickets();
  const source = epicSource(tickets, reads, blockers);
  return { ...board({ port: 4747, ticketSettings: {}, extra: { source } }), reads };
}

function epicTickets(): Map<string, Ticket> {
  return new Map<string, Ticket>([
    ["A11-24", { ...ticket("A11-24"), children: ["A11-27", "A11-25", "A11-26"] }],
    ["A11-25", ticket("A11-25")], ["A11-26", ticket("A11-26")], ["A11-27", ticket("A11-27")],
    ["A11-30", { ...ticket("A11-30"), children: [] }],
    ["A11-40", { ...ticket("A11-40"), children: ["A11-24", "A11-41"] }], ["A11-41", ticket("A11-41")],
  ]);
}

function epicSource(tickets: Map<string, Ticket>, reads: string[], blockers: TicketSource["blockers"] | null): TicketSource {
  return {
    assigned: async () => [present(tickets.get("A11-24"), "the ticket A11-24 in the board fixture"), present(tickets.get("A11-25"), "the ticket A11-25 in the board fixture"), present(tickets.get("A11-30"), "the ticket A11-30 in the board fixture")],
    read: async (key) => { reads.push(key); return tickets.get(key) ?? null; },
    download: async () => [],
    ...(blockers && { blockers }),
  };
}

export async function sayingOnStderr(said: string[], step: AsyncStep): Promise<void> {
  const restore = captureStderr(said);
  try {
    await step();
  } finally {
    restore();
  }
}

function captureStderr(said: string[]): SyncStep {
  const write = process.stderr.write;
  process.stderr.write = ((line: string) => { said.push(line); return true; }) as typeof process.stderr.write;
  return () => { process.stderr.write = write; };
}

export function sayingOnStderrSync(said: string[], step: SyncStep): void {
  const restore = captureStderr(said);
  try {
    step();
  } finally {
    restore();
  }
}
