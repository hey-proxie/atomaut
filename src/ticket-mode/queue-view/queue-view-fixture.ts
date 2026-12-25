// @ts-check
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { temporaryDirectoryForFile } from "../../lib/tmp-fixture.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeTracker } from "../../plugins/fakes/tracker.ts";
import type { PluginsSeam } from "../plugin-settings/plugins-api.ts";
import { saveQueue } from "../queue-store/queue.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { RunEvent } from "../queue/run-log.ts";
import { createBoard } from "../server.ts";
import { parseTicketSettings } from "../settings/settings.ts";
import type { Ticket, TicketSource } from "../ticket-source/source.ts";

const DESCRIPTION = "Given the agents host under load, when the plugins are read, then it answers within 300 ms and says how old its checks are. ".repeat(18);
const NOW = Date.UTC(2026, 9, 25, 20, 0, 0);
const MINUTE = 60_000;

/**
 * The repository paths a plan lists for a ticket: a dozen files across `src/ticket-mode/` and the page.
 * @param n the ticket's number
 */
const pathsOf = (n: number): string[] => Array.from({ length: 12 }, (_, i) => `atomaut:src/ticket-mode/part-${(n + i) % 40}/file-${i}.ts`);
const filesOf = (n: number): string[] => Array.from({ length: 30 }, (_, i) => `src/ticket-mode/part-${(n + i) % 40}/changed-${i}.ts`);

const ticketOf = (ticketNumber: number, status: string, statusType: string) => ({
  key: `A11-${ticketNumber}`, title: `Ticket ${ticketNumber}: the board does something it should do faster, and says so in a sentence of about this length`, description: DESCRIPTION, url: `https://linear.app/a11ign/issue/A11-${ticketNumber}/ticket-${ticketNumber}-the-board-does-something-it-should-do-faster-and`,
  branch: `admin/a11-${ticketNumber}-ticket-${ticketNumber}-the-board-does-something-it-should-do-faster`, updatedAt: "2026-10-25T19:35:35.946Z", status, statusType, statusOrder: 3, team: "A11", project: "Agent org",
  projectSummary: "The board and its workers. Repository: github.com/a11ign/agent-org. ".repeat(4), priority: 2, parent: ticketNumber % 7 === 0 ? "A11-1" : null, labels: [{ name: "Bug", group: null }], assignee: { name: "agent", id: "u-1" },
});

const DONE = { status: "Done", statusType: "completed" } as const;
const IN_PROGRESS = { status: "In Progress", statusType: "started" } as const;

const pullOf = (n: number) => `https://github.com/a11ign/agent-org/pull/${1000 + n}`;

/**
 * A run that finished and whose ticket was completed: its pull request merged.
 * @param ticketNumber the ticket's number
 */
const settledOf = (ticketNumber: number): Entry => ({
  ...baseOf(ticketNumber, "finished", DONE), startedAt: NOW - (180 - ticketNumber) * 9 * MINUTE, finishedAt: NOW - (170 - ticketNumber) * 8 * MINUTE, trackerState: "completed",
  outcome: { kind: "ready-pr", prs: [{ repo: "agent-org", url: pullOf(ticketNumber) }] }, pullStates: { [pullOf(ticketNumber)]: "merged" }, declared: { kind: "closes", urls: [pullOf(ticketNumber)] },
  ...(ticketNumber % 2 === 0 ? { review: [{ repo: "agent-org", url: pullOf(ticketNumber) }] } : {}),
  afterMerge: [{ line: "On the chairman's Mac after the release, the page draws within 1 s.", owner: "Chairman session", role: null }],
} as unknown as Entry);

/**
 * What every run carries: the choice it was queued with, its times, and the lists a worker leaves on it.
 * @param ticketNumber the ticket's number
 * @param phase the run's phase
 * @param state the ticket's status and its type
 */
function baseOf(ticketNumber: number, phase: Entry["phase"], state: Readonly<{ status: string; statusType: string }>): Record<string, unknown> {
  return {
    ticket: ticketOf(ticketNumber, state.status, state.statusType), repos: ["agent-org"], model: "sonnet", effort: "high", planned: true, phase, queuedAt: NOW - (200 - ticketNumber) * 10 * MINUTE, plannedRepo: "agent-org", projectRepo: "agent-org",
    blockers: [{ key: `A11-${ticketNumber - 1}`, state: "completed", status: "Done", pulls: { [pullOf(ticketNumber - 1)]: "merged" }, titles: { [pullOf(ticketNumber - 1)]: "an earlier pull request" } }],
    blockersDeclared: { [pullOf(ticketNumber - 1)]: { kind: "closes", urls: [pullOf(ticketNumber - 1)] } },
    learned: { [pullOf(ticketNumber - 1)]: { key: `A11-${ticketNumber - 1}`, number: 1000 + ticketNumber - 1, file: "plan.md" } },
    paths: pathsOf(ticketNumber), stepPaths: { "1": pathsOf(ticketNumber).slice(0, 6), "2": pathsOf(ticketNumber + 1).slice(0, 6) }, pullFiles: { [pullOf(ticketNumber)]: filesOf(ticketNumber) },
    pullHeads: { [pullOf(ticketNumber)]: { sha: "1fbf0f661a2b3c4d", approved: true } }, outcomeHeads: { [pullOf(ticketNumber)]: "1fbf0f661a2b3c4d" },
    feedback: Array.from({ length: 6 }, (_, i) => ({ at: NOW - i * MINUTE, text: "a review finding, worded at about the length a reviewer words one", kind: "review" })),
    tokens: { input: 19_351_777 + ticketNumber, output: 215_932 }, session: `session-${ticketNumber}`, plannedSteps: [{ n: 1, title: "the first step" }, { n: 2, title: "the second step" }],
  };
}

/**
 * A run that finished with its pull request open and its ticket still in progress: it holds its files.
 * @param ticketNumber the ticket's number
 */
const openOf = (ticketNumber: number): Entry => ({
  ...baseOf(ticketNumber, "finished", IN_PROGRESS), startedAt: NOW - 90 * MINUTE, finishedAt: NOW - 30 * MINUTE, trackerState: "started",
  outcome: { kind: "ready-pr", prs: [{ repo: "agent-org", url: pullOf(ticketNumber) }] }, pullStates: { [pullOf(ticketNumber)]: "open" },
} as unknown as Entry);

/**
 * A run waiting its turn: it contests the files the open and running runs hold, and its ticket changed since it was planned.
 * @param ticketNumber the ticket's number
 */
const queuedOf = (ticketNumber: number): Entry => ({
  ...baseOf(ticketNumber, "queued", IN_PROGRESS), paths: pathsOf(ticketNumber % 4), stepPaths: { "1": pathsOf(ticketNumber % 4).slice(0, 6) },
  ticketChange: { at: NOW - 5 * MINUTE, from: DESCRIPTION, to: `${DESCRIPTION} And it says so in the pull request.` },
  ...(ticketNumber % 3 === 0 ? { lostInRestart: { at: NOW - 20 * MINUTE } } : {}),
} as unknown as Entry);

/**
 * A run being worked: it holds its plan's files, and its worker has said it is on a step.
 * @param ticketNumber the ticket's number
 */
const runningOf = (ticketNumber: number): Entry => ({
  ...baseOf(ticketNumber, "running", IN_PROGRESS), startedAt: NOW - 25 * MINUTE, paths: pathsOf(ticketNumber % 4), stepPaths: { "1": pathsOf(ticketNumber % 4).slice(0, 6) }, workspace: `w${ticketNumber}`, pane: `p${ticketNumber}`, currentStep: 1, worker: { instance: "agents" },
  ...(ticketNumber % 2 === 0 ? { readopted: { at: NOW - 10 * MINUTE, from: "starting" } } : {}),
} as unknown as Entry);

const eventsOf = (ticketNumber: number): RunEvent[] => [
  { kind: "started", at: NOW - 25 * MINUTE, cause: "queue" }, { kind: "round", cause: "asked", reason: null, at: NOW - 20 * MINUTE },
  { kind: "answered", by: "respond", at: NOW - 15 * MINUTE }, ...(ticketNumber % 3 === 0 ? [{ kind: "pr-opened", url: pullOf(ticketNumber), at: NOW - 12 * MINUTE }] : []), { kind: "finished", at: NOW - 10 * MINUTE, outcome: "ready-pr", ticket: `A11-${ticketNumber}` },
] as unknown as RunEvent[];

/**
 * The host's queue: 134 settled runs, 12 with an open pull request, 12 queued and 5 running, with a log for each.
 * The kinds of run are those the pages word differently, so a list view that drops a field a page reads changes a row.
 */
export function hostShapedQueue(): Queue {
  const entries: Entry[] = [];
  for (let n = 100; n < 234; n += 1) entries.push(settledOf(n));
  for (let n = 234; n < 246; n += 1) entries.push(openOf(n));
  for (let n = 246; n < 258; n += 1) entries.push(queuedOf(n));
  for (let n = 258; n < 263; n += 1) entries.push(runningOf(n));
  const runLog = Object.fromEntries(entries.map((entry) => [entry.ticket.key, eventsOf(Number(entry.ticket.key.slice(4)))]));
  return { entries, max: 2, paused: false, runLog };
}

/** What serving a board takes: its queue, what its tracker waits for each time before it lists the tickets, and the plugins' seam. */
export type ServeOptions = Readonly<{ queue: Queue; beforeTickets?: () => Promise<unknown>; tickets?: number; plugins?: PluginsSeam }>;

/** The board's instance on a Unix socket, as an SSH tunnel's far end is: its socket, the `Host` it answers to, its key, and `close`. */
export type Served = Readonly<{ board: ReturnType<typeof createBoard>; socket: string; host: string; key: string; dir: string; close: () => Promise<void> }>;

const KEY = "k".repeat(48);
const BLOCKS = { tracker: { provider: "linear", enabled: true }, codeHost: { provider: "github", enabled: true }, exposure: { provider: "tailscale", port: 5000 } };

/**
 * Serve a board over `queue`, whose tracker lists `tickets` tickets once what `beforeTickets` answers has settled, over a stub pool and the plugins `plugins` names: no program runs and no network is reached.
 * The socket is in a short directory, since a socket's path is cut near 104 bytes and the suite's own TMPDIR is longer than that.
 * @param options the queue, what the tracker waits for and its ticket count, and the plugins
 * @param options.queue the queue the board serves
 * @param options.beforeTickets called each time the tracker is asked for the tickets, which it lists once the answer settles
 * @param options.tickets how many tickets the tracker lists
 * @param options.plugins the plugins seam, when the board has one
 */
export async function serveBoard({ queue, beforeTickets, tickets = 0, plugins }: ServeOptions): Promise<Served> {
  const dir = temporaryDirectoryForFile("queue-view-");
  const hostPath = join(dir, "host.json");
  writeFileSync(hostPath, JSON.stringify({ clones: { "agent-org": "/r/agent-org" }, stateDir: dir, tickets: { providers: BLOCKS } }));
  const settings = parseTicketSettings({ clones: { "agent-org": "/r/agent-org" }, stateDir: dir, tickets: { providers: BLOCKS } });
  const queuePath = join(dir, "tickets", "queue.json");
  saveQueue(queuePath, queue);
  const board = createBoard({ settings, source: heldSource(tickets, beforeTickets), codeHost: createFakeCodeHost(), key: KEY, queuePath, choicePath: join(dir, "choice.json"), hostPath, pool: stubPool(), now: () => NOW, version: null, next: () => null, plugins });
  return listenBoard(board, dir, settings.port);
}

function heldSource(tickets: number, before: (() => Promise<unknown>) | undefined): TicketSource {
  const tracker = createFakeTracker(Array.from({ length: tickets }, (_, n) => ticketOf(n + 1, "Todo", "unstarted") as unknown as Ticket));
  return { ...tracker, assigned: async () => { await before?.(); return tracker.assigned(); } };
}

function stubPool() {
  const noop = () => {};
  return { tick: async () => {}, stop: noop, close: async () => {}, dismiss: async () => {}, remove: async () => {}, respond: async () => {}, reconcile: async () => {}, ensureSession: async () => {}, refreshTracker: async () => {}, watchFeedback: noop,
    releaseReviewers: noop, retargetStacked: noop, rebaseStacked: async () => {}, applyEdit: async () => {}, discardEdit: noop, stopWriterRun: noop, reviewNewHeads: noop };
}

async function listenBoard(board: ReturnType<typeof createBoard>, dir: string, port: number): Promise<Served> {
  const server = createServer((request, response) => void board.handle(request, response));
  const socketDir = mkdtempSync("/tmp/ao-qv-");
  const socket = join(socketDir, "s");
  await new Promise<void>((done) => server.listen(socket, done));
  server.unref();
  return { board, socket, host: `127.0.0.1:${port}`, key: KEY, dir, close: () => new Promise<void>((done) => server.close(() => { rmSync(socketDir, { recursive: true, force: true }); done(); })) };
}
