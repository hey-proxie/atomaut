/**
 * Split out of `src/ticket-mode/server.ts` so every part stays within 500 lines (max-lines burndown, module 29 declarations).,Moved: Board, BoardDeps, FEEDBACK_MS, REVIEW_START_MS, Sweeping, answerRoute, changesOf, dismissFinishedRoute, intervalMs, maxRoute, openChildren, overrideOverlap, pausedRoute, pluginActionRoute, publishRoute, queueMutationOf, queuedTicket, recordFix, releaseUnlinked, requestMode, runNodeProgram, stalledReviewerSweeps, startFeedbackSweeps, storeRoute, subIssueTickets, updateReader, writerChoice, writerPlacement, writerRunAction. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { homedir } from "node:os";
import { spawn } from "node:child_process";
import { type TerminalMint } from "./terminal-pair.ts";
import { AnswerNotDelivered, createPool, type PoolDeps } from "./pool.ts";
import { releaseWait } from "./queue/queue-blocker-wait.ts";
import { defaultDrainStore, updateNoteOf } from "./pool-drain.ts";
import { runningToolVersion, toolDir } from "../install/tool-versions.ts";
import { nextVersion, toolFolderReads } from "./update-next.ts";
import { countFix, interventionsView, type InterventionsView } from "./queue/interventions.ts";
import { type QueuedChoice } from "./queue/queue-rechoose.ts";
import {
  childOrder, type Queue, type RunChoice, type WriterRun,
} from "./queue/queue-entries-and-outcomes.ts";
import { type Placement, placementOf } from "./writer-placement.ts";
import {
  approve, queuePublish, setMax, pauseQueue, resumeQueue, startAnyway,
} from "./queue/queue-transitions.ts";
import { dismissFinishedWriters, dismissWriter, writerOf } from "./queue.ts";
import { type TicketSettings } from "./settings.ts";
import { type Change } from "./settings-edit.ts";
import { type PluginsApi, type PluginsSeam } from "./plugins-api.ts";
import { PluginCommandRefusal } from "../plugins/manage.ts";
import { SecretRefusal } from "./secrets.ts";
import { isObject } from "./json-value.ts";
import type { Json } from "./local-http.ts";
import type { Ticket, TicketSource } from "./source.ts";
import type { CodeHost } from "../plugins/contracts/code-host.ts";
import type { Exposure } from "../plugins/contracts/exposure.ts";
import { type BudgetView } from "./budget-route.ts";
import { type PressureRead } from "./host-route.ts";
import { CLONE_INSTALL_MS } from "./clone-install/sweep.ts";
import { lessonsRoute } from "./retro/lessons-route.ts";
import { afterMergeRoute } from "./after-merge/route.ts";
import { sessionAnswerRoute } from "./session-answers.ts";
import { sessionAsksRoute } from "./session-asks.ts";
import { boardSignalsRoute } from "./board-signals/route.ts";
import { filingsRoute } from "./board-filing/route.ts";
import { type Readiness, type ReadinessDeps } from "./readiness.ts";
import { type ReadBoard, type SavedChoice, writersViewOf } from "./read-routes.ts";
import { queueView } from "./queue-view.ts";

/** How often the open pull requests of runs Ready to merge are read for new feedback. Each is one GitHub request per pull request. */
export const FEEDBACK_MS = 180_000;

/**
 * How often the open pull requests are looked at for a head whose checks have gone green and that has no review (A11-306). The first review starts at the first look that reads the head's checks green, so this is the longest
 * the board leaves a green head unreviewed: well inside the 2 minutes it is to start within (`REVIEW_START_LIMIT_MS`), where the feedback cadence above left up to 3 minutes. `ATOMAUT_REVIEW_START_MS` shortens it for the load script, as `ATOMAUT_FEEDBACK_MS` does the rest.
 */
export const REVIEW_START_MS = 60_000;

export type BoardDeps = Readonly<{
  settings: TicketSettings;
  source: TicketSource;
  /** The enabled code host plugin's implementation, which the pool reads every pull request through (A11-160). */
  codeHost: CodeHost;
  key: string;
  /** The host file the Settings page reads, fresh on each request: `ATOMAUT_HOST`'s file when unset. */
  hostPath?: string;
  queuePath: string;
  choicePath: string;
  pool?: Sweeping<Pick<ReturnType<typeof createPool>, "tick" | "stop" | "close" | "dismiss" | "remove" | "respond" | "reconcile" | "ensureSession" | "refreshTracker" | "watchFeedback" | "releaseReviewers" | "retargetStacked" | "rebaseStacked" | "applyEdit" | "discardEdit" | "stopWriterRun" | "reviewNewHeads"> & Partial<Pick<ReturnType<typeof createPool>, "retry" | "cloneMissing" | "startGreenReviewers" | "recoverStalledReviewers" | "keepRunsCapped" | "held" | "figures" | "endStarts" | "settleCloses" | "hostAlerts" | "pullReviews" | "claimWarning" | "holdsForPressure" | "heldForFit" | "reviewerRunKeys" | "phaseOfRun" | "waitsOnFleetJob" | "tellRun" | "noteCommandStopped" | "talk" | "reviewerState" | "answer" | "readPane" | "typeIntoPane" | "review">>>;
  poolDeps?: Omit<PoolDeps, "settings" | "source" | "codeHost" | "hook">;
  now?: () => number;
  /**
   * The enabled exposure plugin (A11-162), which says the name this machine answers to and the terminal's address under it. Only the terminal's address and its pairing ask, and an
   * exposure that serves nothing (`local`) is never asked for a name.
   */
  exposure?: Exposure;
  /** The worker terminal's pairing code, minted for a paired browser following a worker link (A11-93). Default: herdr web ui's own, on loopback. */
  mintTerminal?: () => Promise<TerminalMint>;
  /** The repositories (`owner/name`) whose Dependabot pull requests become tickets (A11-255): the ones the reviewer gate names, unless a test names its own. */
  repositories?: () => readonly string[];
  /** The version this instance runs (A11-169): `TOOL_ROOT`'s own when absent, and null for a test that names none. */
  version?: string | null;
  /** The version an `atomaut update` is moving this instance to, while it is moving (A11-217): the tool folder's own when absent, and null for a test that names none. */
  next?: () => string | null;
  /** What the Settings page's Plugins section reads and runs through (A11-163): the real catalog, loader and programs unless a test replaces them. */
  plugins?: PluginsSeam;
  /** Whether the plugins' checks start when the board is made, so the first page read finds them (A11-270): `serve` sets it; a test's board starts none. */
  warmPlugins?: boolean;
  /** What `/api/health` answers (A11-282): the loop's delay and the spawns that held it, or the request thread's view of both threads. Absent, the route is not served, as on an instance from before it. */
  health?: () => unknown;
  /** What `/api/budget` answers (HEY-143): the jobserver's budget and leases. Absent, the route is not served. */
  budget?: () => BudgetView;
  /** What `/api/host` says of the host's pressure (HEY-143). Absent, it says nothing of it. */
  pressure?: () => PressureRead;
  /** Told the queue after every change to it: the board thread posts the request thread a snapshot (A11-282). */
  queueChanged?: (queue: Queue) => void;
  /** How a ticket's readiness is asked of the model (A11-443): a headless `claude` on the cheap model unless a test names its own. */
  askReadiness?: ReadinessDeps["ask"];
}>;

/** What the routes act on: the reads' board (`read-routes.ts`), with the seams, the queue's store and pool as the writes take them, and the functions that make a queue change. */
export type Board = ReadBoard & Readonly<{
  deps: BoardDeps;
  store: { get: () => Queue; set: (next: Queue) => void };
  pool: NonNullable<BoardDeps["pool"]>;
  now: () => number;
  wake: () => void;
  queueTickets: (tickets: readonly Ticket[], choice: RunChoice, options: { plan: boolean; again?: boolean; keepExisting?: boolean }) => readonly QueuedChoice[];
  plugins: PluginsApi;
  readiness: Readiness;
}>;

/** Runs `program` as a module in a child of this Node, and answers how it ended. Not a synchronous spawn, so the board thread's loop is not held while the child works (A11-282). Never rejects. */
export function runNodeProgram(program: string, timeoutMs: number): Promise<{ status: number | null; error?: Error }> {
  return new Promise((done) => {
    try {
      const child = spawn(process.execPath, ["--input-type=module", "-e", program], { stdio: ["ignore", "inherit", "inherit"], timeout: timeoutMs });
      child.once("error", (error) => done({ status: null, error }));
      // A child ended by a signal, such as the timeout's, has no status: it is said with what ended it, as `spawnSync` said it.
      child.once("close", (status, signal) => done(signal === null ? { status } : { status: null, error: new Error(`the check was ended by ${signal} (it is given ${timeoutMs / 1000} s)`) }));
    } catch (error) {
      done({ status: null, error: error instanceof Error ? error : new Error(String(error)) });
    }
  });
}

/** The pool's sweeps answer a promise (A11-356: they wait on the code host's reads), and a stand-in that does the work at once answers none: the server waits for whichever it is given. */
export type Sweeping<P> = { [K in keyof P]: K extends "watchFeedback" | "releaseReviewers" | "retargetStacked" | "reviewNewHeads" | "startGreenReviewers" | "recoverStalledReviewers" ? (() => void | Promise<void>) | Extract<P[K], undefined> : P[K] };

/**
 * An interval the load script and its tests shorten (A11-282): `ATOMAUT_<name>`, a whole number of ms, or `fallback` when it is absent or is not one. Not a host setting,
 * so the Settings page does not name it.
 */
export function intervalMs(env: NodeJS.ProcessEnv, name: string, fallback: number): number {
  const value = Number(env[`ATOMAUT_${name}`]);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

/**
 * The sweeps the server runs on the feedback cadence, each on its own timer (A11-106): one that throws is said, and the others still run on theirs. `every` is
 * what schedules a sweep, which `serve` passes `setInterval` for, so a test sees each sweep and its interval without a timer.
 */
export function startFeedbackSweeps(pool: Sweeping<Pick<ReturnType<typeof createPool>, "watchFeedback" | "releaseReviewers" | "retargetStacked" | "rebaseStacked" | "reviewNewHeads"> & Partial<Pick<ReturnType<typeof createPool>, "startGreenReviewers" | "recoverStalledReviewers" | "cloneMissing" | "keepRunsCapped">>>,
  every: (run: () => void, ms: number) => unknown, board: { dependencyUpdates?: () => void | Promise<void>; unroutedWaits?: () => void | Promise<void>; idleBlockers?: () => void | Promise<void>; idleFill?: () => void | Promise<void>; retro?: () => void | Promise<void>; operator?: () => void | Promise<void>; ciLedger?: () => void; cloneInstall?: () => void | Promise<void> } = {}): void {
  const sweeps: { sweep: () => unknown; failure: string; ms?: number }[] = [
    { sweep: () => pool.watchFeedback(), failure: "the pull requests' feedback could not be read" },
    // Its own sweep, not `watchFeedback`'s: that one returns early when no run is watched, and a merged run is no longer watched.
    { sweep: () => pool.releaseReviewers(), failure: "the reviewers of merged or closed pull requests could not be released" },
    // A stacked pull request is retargeted when its base merges, whether or not a run is watched.
    { sweep: () => pool.retargetStacked(), failure: "the stacked pull requests' bases could not be checked" },
    // The stacked branches are rebased when their blocker's branch moves (A11-116). Asynchronous, so a failure is said when it settles.
    { sweep: () => pool.rebaseStacked(), failure: "the stacked branches could not be rebased" },
    // A reviewer on each new head of every open pull request, whatever its run is in (A11-119): not the watched runs' only.
    { sweep: () => pool.reviewNewHeads(), failure: "the reviewers of open pull requests could not be started" },
    // A repository of the organisation this machine has no clone of is cloned (A11-355), so a plan or a worker that names one finds it. Asynchronous, so a failure is said when it settles.
    ...(pool.cloneMissing === undefined ? [] : [{ sweep: () => pool.cloneMissing?.(), failure: "the organisation's repositories could not be cloned" }]),
    // The first review of a green head, on its own minute: the idle time between a green head and its review is its reviewer's start waiting for a sweep (A11-306).
    ...(pool.startGreenReviewers === undefined ? [] : [{ sweep: () => pool.startGreenReviewers?.(), failure: "the reviewers of green pull requests could not be started", ms: REVIEW_START_MS }]),
    ...stalledReviewerSweeps(pool),
    ...(pool.keepRunsCapped === undefined ? [] : [{ sweep: () => pool.keepRunsCapped?.(), failure: "the panes' run scopes and OOM scores could not be checked", ms: REVIEW_START_MS }]),
    // A Dependabot major, or a group whose gate stays red, is asked of the ticket writer once (A11-255). Asynchronous, so a failure is said when it settles.
    ...(board.dependencyUpdates === undefined ? [] : [{ sweep: board.dependencyUpdates, failure: "the dependency updates could not be turned into tickets" }]),
    // A wait on a person that names no item of the escalation list fires `unrouted-human-wait` after 30 minutes, and its kind is filed once (A11-461). Asynchronous, so a failure is said when it settles.
    ...(board.unroutedWaits === undefined ? [] : [{ sweep: board.unroutedWaits, failure: "the waits on a person that no item of the escalation list names could not be read" }]),
    // A ticket In Progress with no run that holds queued runs back is completed or queued (A11-347). Asynchronous, so a failure is said when it settles.
    ...(board.idleBlockers === undefined ? [] : [{ sweep: board.idleBlockers, failure: "the tickets that hold queued runs back with no run could not be completed or queued" }]),
    ...(board.idleFill === undefined ? [] : [{ sweep: board.idleFill, failure: "the idle slots could not be filled from the ready backlog" }]),
    // The daily ticket-mode retro writes each repository's lessons (A11-432): it does nothing unless tickets.lessons is on and today's has not run. Asynchronous, so a failure is said when it settles.
    ...(board.retro === undefined ? [] : [{ sweep: board.retro, failure: "the daily retro could not write the lessons" }]),
    ...(board.operator === undefined ? [] : [{ sweep: board.operator, failure: "the operator run could not read the board or its ledger" }]),
    ...(board.ciLedger === undefined ? [] : [{ sweep: board.ciLedger, failure: "the CI ledger could not be written" }]),
    ...(board.cloneInstall === undefined ? [] : [{ sweep: board.cloneInstall, failure: "the clones' installs could not be refreshed", ms: CLONE_INSTALL_MS }]),
  ];
  const said = (failure: string, err: unknown) => process.stderr.write(`ticket:serve: ${failure}: ${String((err as Error)?.message ?? err)}\n`);
  for (const { sweep, failure, ms = FEEDBACK_MS } of sweeps) {
    // A sweep waits on the code host's reads (A11-356), so one can still be running when its next turn comes: it is not started over itself, and the next turn after it settles runs it again.
    let running = false;
    every(() => {
      if (running) return;
      try {
        const done = sweep();
        if (done instanceof Promise) {
          running = true;
          done.catch((err: unknown) => said(failure, err)).finally(() => { running = false; });
        }
      } catch (err) {
        said(failure, err);
      }
    }, ms);
  }
}

/** The sweep that continues, then replaces, a reviewer herdr calls working that retries a provider error or says nothing (HEY-260), for a `pool` that has it. */
function stalledReviewerSweeps(pool: Readonly<{ recoverStalledReviewers?: () => void | Promise<void> }>): { sweep: () => unknown; failure: string; ms: number }[] {
  return pool.recoverStalledReviewers === undefined ? [] : [{ sweep: () => pool.recoverStalledReviewers?.(), failure: "the stalled reviewers could not be recovered", ms: REVIEW_START_MS }];
}

/**
 * The routes over the files the board keeps beside its queue: its After-merge checks, lessons, session asks and signals.
 *
 * @param board what holds the settings, the queue and the clock
 * @param request the request's method, path, body and query
 */
export function storeRoute(board: Board, request: Readonly<{ method: string; path: string; body: Json; query: URLSearchParams }>): [number, unknown] | undefined {
  const { settings, store, now } = board;
  const { method, path, body, query } = request;
  const { stateDir } = settings;
  const asks = { stateDir, now, queue: store.get };
  return afterMergeRoute({ stateDir, now }, method, path, body)
    ?? lessonsRoute({ stateDir, on: settings.lessons === true }, method, path, body)
    ?? sessionAsksRoute(asks, method, path, query)
    ?? sessionAnswerRoute(asks, method, path, body)
    ?? boardSignalsRoute({ stateDir, now }, method, path)
    ?? filingsRoute({ stateDir, now }, { method, path, body, query });
}

/** A person removed the relation `blocker` blocks `waiter` on `board` (HEY-248): the waiter's queued run, if the board stopped it for a wait on `blocker`, no longer waits on it, and the pool is woken to start it. */
export function releaseUnlinked(board: Board, blocker: string, waiter: string): void {
  const { store, now, wake } = board;
  const before = store.get();
  const after = releaseWait(before, { key: waiter, blockers: [blocker], by: "unlink", now: now() });
  if (after === before) return;
  store.set(after);
  process.stderr.write(`ticket:serve: ${waiter} no longer waits on ${blocker}: a person removed the relation\n`);
  wake();
}

/**
 * The queued run's change that leaves the answer to the queue's view: approve, respond, talk, start anyway, stop, close, dismiss, and the edit's apply or discard. The pool's, like Close:
 * a parked run's workspace is closed before its round is queued, and a refusal is named (A11-154). A talk session needs a saved session to resume, and says so when there is none. A person's
 * override of the overlap wait is recorded on the run and logged (A11-125). The pool's, like Close: a parked run's workspace is closed before the run leaves the board. Apply re-reads the
 * ticket before it writes, and Discard drops the proposal the queue holds (A11-91). Only a person's request does either.
 *
 * @param parts what the change acts on
 * @param parts.board the board the run is on
 * @param parts.verb the run's action, from the path
 * @param parts.key the run's key
 */
export async function queueMutationOf({ board, verb, key }: Readonly<{ board: Board; verb: string; key: string }>): Promise<void> {
  const { store, pool, now } = board;
  if (verb === "approve") store.set(approve(store.get(), key, now()));
  if (verb === "respond") await pool.respond(key);
  if (verb === "talk") pool.talk?.(key);
  if (verb === "start-anyway") await overrideOverlap({ board, key });
  if (verb === "stop") pool.stop(key);
  if (verb === "close") await pool.close(key);
  if (verb === "dismiss") await pool.dismiss(key);
  if (verb === "apply-edit") await pool.applyEdit(key);
  if (verb === "discard-edit") pool.discardEdit(key);
}

/**
 * A person's override of the overlap wait, which the board records on the run and logs (A11-125).
 *
 * @param parts what the override acts on
 * @param parts.board the board the run is on
 * @param parts.key the run's key
 */
async function overrideOverlap({ board, key }: Readonly<{ board: Board; key: string }>): Promise<void> {
  const { store, now } = board;
  store.set(startAnyway(store.get(), key, now()));
  process.stderr.write(`ticket:serve: ${key} starts anyway: a person overrode its overlap with ${store.get().entries.find((e) => e.ticket.key === key)?.overlapOverride?.holder ?? "a run"}\n`);
}

/**
 * A person's answer to the run waiting on them (A11-250): `{ answer, who? }`. The pool writes it into the ticket's Decisions and then sends it to the run. The answer is the queue and what the pool did: `written`, `delivered`
 * and, when the run was not told, `why`. A refusal is a 400 with its reason; an answer in the ticket that herdr would not take to the run is a 502, which says so.
 */
export async function answerRoute(board: Board, key: string, body: Json): Promise<[number, unknown]> {
  const { pool, wake } = board;
  if (pool.answer === undefined) throw new Error("this board takes no answers");
  if (typeof body.answer !== "string") throw new Error("answer must be the text of the person's answer");
  if (body.who !== undefined && typeof body.who !== "string") throw new Error("who must be the name the answer is recorded under");
  try {
    const answered = await pool.answer(key, { answer: body.answer, ...(body.who === undefined ? {} : { who: body.who }) });
    wake();
    return [200, { ...queueView(board), ...answered }];
  } catch (error) {
    if (!(error instanceof AnswerNotDelivered)) throw error;
    wake();
    return [502, { error: error.message, written: true, delivered: false }];
  }
}

/**
 * The Plugins section's actions (A11-163): install, enable, disable and uninstall a plugin, written as `atomaut plugin` writes them, through the one writer. A refusal is the CLI's sentence and
 * nothing is written. The change takes effect when the board restarts, which the answer says. `/api/plugins/secret` stores a secret typed on the page (A11-445): its answer and its refusals never
 * carry the value, and nothing on this route logs the body.
 */
export async function pluginActionRoute(board: Board, method: string, path: string, body: Json): Promise<[number, unknown] | undefined> {
  const notAPluginAction = method !== "POST" || (path !== "/api/plugins/action" && path !== "/api/plugins/secret");
  if (notAPluginAction) return undefined;
  try {
    return [200, path === "/api/plugins/secret" ? await board.plugins.secret(body) : await board.plugins.act(body)];
  } catch (error) {
    if (!(error instanceof PluginCommandRefusal) && !(error instanceof SecretRefusal)) throw error;
    return [400, { error: error.message }];
  }
}

/** The changes a Settings edit names: each a key with its value, or with `remove: true`. */
export function changesOf(value: unknown): Change[] {
  if (!Array.isArray(value)) throw new Error("changes must be a list of { key, value } or { key, remove: true }");
  return value.map((change): Change => {
    if (!isObject(change) || typeof change.key !== "string") throw new Error("each change names a key");
    if (change.remove === true) return { key: change.key, remove: true };
    if (change.value === undefined) throw new Error(`${change.key} names no value, and is not removed`);
    return { key: change.key, value: change.value };
  });
}

/**
 * The mode a new-ticket request names: "quick" when it names none, and a grill only on a machine that names a terminal, where the run's terminal opens.
 *
 * @param body the request as the route was sent it
 * @param settings the machine's ticket settings
 */
export function requestMode(body: Json, settings: TicketSettings): "quick" | "grill" {
  const mode = body.mode === undefined ? "quick" : body.mode;
  if (mode !== "quick" && mode !== "grill") throw new Error("mode must be \"quick\" or \"grill\"");
  if (mode === "grill" && settings.terminal === null) throw new Error("grill needs tickets.terminal, where the run's terminal opens: name it in the host file, or choose quick");
  return mode;
}

/**
 * The notification centre's Clear all: the finished requests the page lists (`ids`; all of them when it names none) go in one write, and a request still under way is left as it is.
 * Ids that are present but not a list of strings are refused, never read as "none named", which would clear work the caller did not name.
 *
 * @param board the board the requests are dismissed on
 * @param body the request as the route was sent it
 */
export async function dismissFinishedRoute(board: Board, body: Json): Promise<[number, unknown]> {
  const { store, wake } = board;
  if (body.ids !== undefined && !(Array.isArray(body.ids) && body.ids.every((id) => typeof id === "string"))) throw new Error("ids must be a list of new-ticket request ids");
  store.set(dismissFinishedWriters(store.get(), body.ids as string[] | undefined));
  wake();
  return [200, writersViewOf(store.get())];
}

/**
 * A new-ticket request's stop or dismiss: the request must be this board's own, and the run is stopped or its record dismissed.
 *
 * @param board the board the request is on
 * @param run the request's id
 * @param verb the action, from the path
 */
export async function writerRunAction(board: Board, run: string, verb: string): Promise<[number, unknown]> {
  const { store, pool, wake } = board;
  if (writerOf(store.get(), run) === undefined) throw new Error(`no new-ticket request ${run}`);
  if (verb === "stop") pool.stopWriterRun(run);
  if (verb === "dismiss") store.set(dismissWriter(store.get(), run));
  wake();
  return [200, writersViewOf(store.get())];
}

/**
 * The model and effort a new-ticket request is stamped with: the saved choice's writer parts, read now, else the host file's. A machine that names no writer is said to name none,
 * though a caller that checked before it asked has already said so.
 *
 * @param parts what the request is stamped from
 * @param parts.settings the machine's ticket settings
 * @param parts.saved the saved choice, read now
 */
export function writerChoice({ settings, saved }: Readonly<{ settings: TicketSettings; saved: SavedChoice }>): Readonly<{ model: string; effort: string }> {
  if (settings.writer === null) throw new Error("this machine names no tickets.writer, so it writes no tickets: name one in the host file");
  return { model: saved.writerModel ?? settings.writer.model, effort: saved.writerEffort ?? settings.writer.effort };
}

/**
 * Who places a new-ticket request's ticket (A11-199), from the body's `placement` and the choices `writerForm` read. A body that names no placement is read as
 * the form implies, so a caller from before placement keeps its behaviour. An `auto` request that names a choice is refused rather than dropped, so a caller
 * that thinks it placed a ticket learns it did not. Throws naming the fault.
 */
export function writerPlacement(body: Json, form: WriterRun["form"]): Placement {
  if (body.placement === undefined) return placementOf(form);
  if (body.placement !== "auto" && body.placement !== "manual") throw new Error("placement must be \"auto\" or \"manual\"");
  if (body.placement === "auto" && placementOf(form) === "manual") {
    throw new Error("auto placement names no project, repository, goal, priority or parent: send placement manual to name them");
  }
  return body.placement;
}

/**
 * The parent's open sub-issues, as the tracker reads them now: a ticket the tracker has none of, and one with no open sub-issue, throw as the route says.
 *
 * @param board the board the tracker is read through
 * @param key the parent's key
 */
export async function openChildren(board: Board, key: string): Promise<readonly string[]> {
  const parent = await board.source.read(key);
  if (parent === null) throw new Error(`no ticket ${key}`);
  const children = parent.children ?? [];
  if (children.length === 0) throw new Error(`${key} has no open sub-issues: queue it as it is`);
  return children;
}

/**
 * The parent's open sub-issues read as tickets, in the order the tracker's blocking relations give them, with the ones that are themselves parents named: their own rows offer their children.
 *
 * @param board the board the tracker is read through
 * @param key the parent's key
 * @param children the parent's open sub-issue keys
 */
export async function subIssueTickets(board: Board, key: string, children: readonly string[]): Promise<Readonly<{ tickets: Ticket[]; nested: readonly string[]; note: string | null }>> {
  const { source } = board;
  const order = childOrder(children, source.blockers ? await source.blockers(children) : null);
  const read: Ticket[] = [];
  for (const child of order.keys) read.push(await queuedTicket(board, child, key));
  const nested = read.filter((ticket) => (ticket.children?.length ?? 0) > 0).map((ticket) => ticket.key);
  return { tickets: read.filter((ticket) => !nested.includes(ticket.key)), nested, note: order.note };
}

/**
 * The ticket a queue route adds: the page's copy, else the tracker's. A ticket with an open decision is queued like any other, and its planner settles it (A11-257).
 * Throws when the tracker has no such ticket: `of` names the parent it is a sub-issue of, when it is one.
 */
export async function queuedTicket({ known, source }: Pick<Board, "known" | "source">, key: string, of?: string): Promise<Ticket> {
  const copy = known.tickets.get(key);
  if (copy !== undefined) return copy;
  const fresh = await source.read(key);
  if (fresh === null) throw new Error(of === undefined ? `no ticket ${key}` : `no ticket ${key}, a sub-issue of ${of}`);
  return fresh;
}

/**
 * The queue published: its tickets handed to the publisher, when this machine names one.
 *
 * @param board the board the queue is published on
 * @param body the request as the route was sent it
 */
export async function publishRoute(board: Board, body: Json): Promise<[number, unknown]> {
  const { settings, store, now, wake } = board;
  if (settings.publish === null) throw new Error("this machine names no tickets.publish (or its publisher is disabled), so it publishes nothing");
  store.set(queuePublish(store.get(), Array.isArray(body.keys) ? body.keys.map(String) : [], now(), settings.publishWhen));
  wake();
  return [200, queueView(board)];
}

/**
 * The queue paused or resumed, as the request says.
 *
 * @param board the board the queue is paused on
 * @param body the request as the route was sent it
 */
export async function pausedRoute(board: Board, body: Json): Promise<[number, unknown]> {
  const { store, wake } = board;
  if (typeof body.paused !== "boolean") throw new Error("paused must be true or false");
  store.set(body.paused ? pauseQueue(store.get()) : resumeQueue(store.get()));
  wake();
  return [200, queueView(board)];
}

/**
 * The queue's cap, set by hand.
 *
 * @param board the board the cap is set on
 * @param body the request as the route was sent it
 */
export async function maxRoute(board: Board, body: Json): Promise<[number, unknown]> {
  const { store, wake } = board;
  store.set(setMax(store.get(), Number(body.max)));
  wake();
  return [200, queueView(board)];
}

/**
 * A chairman session's fix made by hand, counted with the Needs-you cards in the health number (A11-257). The tally is a count: what was fixed is required, so a fix is never recorded blind, and `key` is the ticket
 * it was for, when it was for one. The board's log keeps both words, since the tally keeps neither. Answers the view after it.
 */
export function recordFix({ store, now }: Pick<Board, "store" | "now">, body: Json): InterventionsView {
  if (typeof body.what !== "string" || body.what.trim() === "") throw new Error("say what was fixed by hand: { \"what\": \"<what>\", \"key\": \"<ticket, optional>\" }");
  if (body.key !== undefined && typeof body.key !== "string") throw new Error("key must be a ticket key, or left out");
  store.set(countFix(store.get(), now()));
  process.stderr.write(`ticket:serve: a fix made by hand is counted${body.key === undefined ? "" : ` for ${body.key}`}: ${body.what.trim()}\n`);
  return interventionsView(store.get(), now());
}

/**
 * What the board is told of the update: the version this instance runs, the breaking update that drains, read from the drain record each time it is asked (A11-169), and `next`, the version a
 * normal or breaking update is moving to while `atomaut update` holds its lock (A11-217), which the page reads to know a restart is an update's. A checkout install has no tool folder, so no `next`.
 */
export function updateReader(deps: BoardDeps, store: Pick<Board["store"], "get">): Board["update"] {
  const drainStore = deps.poolDeps?.drain ?? defaultDrainStore();
  const version = deps.version === undefined ? runningToolVersion() : deps.version;
  const reads = toolFolderReads(toolDir(process.env, homedir()));
  const next = deps.next ?? (() => nextVersion(version, reads));
  // A folder that cannot be read while an update builds is no reason to fail the queue read: the page then has no target, as before.
  const nextOrNull = (): string | null => {
    try {
      return next();
    } catch {
      return null;
    }
  };
  return () => ({ version, note: updateNoteOf(drainStore.read(), store.get()), next: nextOrNull() });
}
