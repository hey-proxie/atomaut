/**
 * Split out of `src/ticket-mode/server.ts` so every part stays within 500 lines (max-lines burndown, module 45 declarations).,Moved: CHOICE_PARTS, ChoiceView, QueueChildrenView, Refusal, STARTUP_PROGRAM, STOPPED_BEFORE_QUEUEING, TERMINAL_PAIR_MS, TICKET_KEY, TRACKER_MS, TakenCheck, applyChange, checkEffort, checkModel, checkedForQueue, childrenNote, choiceRoute, clearable, editFileOf, gateRepositories, grillTarget, grillTicketRoute, heldRepoRoutes, hostReaderOf, limitNotesOf, mcpDepsOf, moveDepsOf, owningDepsOf, queueActionOf, queueActionRoute, queueChildrenRoute, queueRoute, readHolder, refusalOf, refuseTaken, rememberHolder, servedName, settingKeysOf, settingsEditRoute, terminalPairRoute, trackerLabelOf, unreadable, validChange, validRunChoice, writeChoice, writerForm. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { existsSync, renameSync, writeFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname } from "node:path";
import { boardKeyPath } from "./board-key.ts";
import { readOrNull } from "../install/paths.ts";
import { localTerminalPort } from "../install/terminal.ts";
import { mintTerminalCode } from "./terminal-pair.ts";
import { decisionRoute } from "./decision-route.ts";
import { decisionLanded } from "./pool-decisions-change.ts";
import { type McpRouteDeps } from "./mcp-routes.ts";
import { repoHoldRoute } from "./repo-holds/release-route.ts";
import { moveRoute, type MoveRequest, type MoveRouteDeps } from "./repo-holds/move-route.ts";
import {
  fileOnOwningBoard, movedRepoNamed, owningBoardDeps, type OwningBoardDeps,
} from "./repo-holds/owning-board.ts";
import { reviewedRepositoriesOf, warmOrigins } from "./reviewer-port.ts";
import { inWork, takenRefusal, takenState } from "./pick-taken.ts";
import { amend, childOrder, type RunChoice } from "./queue/queue-entries-and-outcomes.ts";
import { queueWriter } from "./queue.ts";
import { hostFilePath, type TicketSettings } from "./settings.ts";
import { EFFORTS, MODELS } from "./settings-read.ts";
import type { View } from "./settings-view.ts";
import { type EditFile, previewEdit, restoreBackup, saveEdit } from "./settings-edit.ts";
import type { Json } from "./local-http.ts";
import type { Ticket, TicketSource } from "./source.ts";
import type { Exposure } from "../plugins/contracts/exposure.ts";
import { pageAddressOf } from "./page-address-route.ts";
import { paneInputRoute } from "./pane-input-route.ts";
import { defaultHostDeps, readHost } from "./host-route.ts";
import { PRIORITIES } from "./writer.ts";
import { sectionsNeeded } from "./open-decisions.ts";
import { noteFiled, noteRefused } from "./tracker-upkeep/sweep.ts";
import { holdsRun, readChoice, readRoute, type SavedChoice, writersViewOf } from "./read-routes.ts";
import { queueView, type QueueView } from "./queue-view.ts";
import {
  answerRoute, changesOf, openChildren, queueMutationOf, queuedTicket, releaseUnlinked,
  subIssueTickets, writerChoice,
} from "./server-m1.ts";
import type { Board, BoardDeps } from "./server-m1.ts";

/** How often the tracker is asked whether finished runs' tickets are done. A merge is not urgent news, and every read is a Linear request. */
export const TRACKER_MS = 120_000;

/** How long herdr web ui may take to mint a terminal pairing code before the link goes out plain (A11-93). */
const TERMINAL_PAIR_MS = 5_000;

/** A rule that also accepts "", which clears the part: the host file's value is in force again. */
const clearable = (check: (value: string) => void) => (value: string) => { if (value !== "") check(value); };

/** Each part of the saved choice, with the rule its value is held to. The writer's parts may be cleared. */
const CHOICE_PARTS: Readonly<Record<keyof SavedChoice, (value: string) => void>> = {
  model: checkModel, effort: checkEffort, planModel: checkModel, planEffort: checkEffort,
  writerModel: clearable(checkModel), writerEffort: clearable(checkEffort),
};

const TICKET_KEY = /^[A-Za-z][A-Za-z0-9]*-\d+$/;

/** What `/api/choice` answers: the choice as saved. */
export type ChoiceView = Readonly<{ choice: SavedChoice }>;

/** What `/api/queue-children` answers: the queue after, the keys it queued, and a note on any it left out or ordered by identifier, or null. */
export type QueueChildrenView = Readonly<{ queue: QueueView; keys: readonly string[]; note: string | null }>;

/** A queue route's answer when it refuses: the status and the sentence. */
type Refusal = Readonly<{ status: number; error: string }>;

/** What {@link refuseTaken} found: the refusal, or null, and the tickets to queue, each the tracker's copy where the check read it again. */
type TakenCheck = Readonly<{ refusal: Refusal | null; tickets: readonly Ticket[] }>;

/** What a stopped request's queueing answers (A11-420): it queues nothing. */
export const STOPPED_BEFORE_QUEUEING = "the request was stopped on the board before its tickets were queued";

/**
 * The child's program (A11-84): activate the code host plugin (the wrapper is its), load the host module and run the start-up check of the routing wrapper. A process boundary keeps the gate's closure out of this instance, as
 * `work-gate.ts` does for `host:check`, and a host the module cannot load on (no declaration of its project) is one line on stderr, never a stack: the instance starts anyway.
 */
export const STARTUP_PROGRAM = `import(${JSON.stringify(new URL("../plugins/activate-host.ts", import.meta.url).href)})`
  + ".then((activation) => activation.activateCodeHost())"
  + `.then(() => import(${JSON.stringify(new URL("../host-units/gh-wrapper-and-notes.ts", import.meta.url).href)}))`
  + ".then((host) => host.startupGhWrapper())"
  + ".catch((cause) => { process.stderr.write(`ERROR gh wrapper: cannot be checked (${String(cause?.message ?? cause).split(\"\\n\")[0]})\\n`); });";

/**
 * The routes of a held repository: a person's release of its hold (HEY-109), and the move of a queued run to the board that owns it (HEY-138).
 *
 * @param board what holds the queue, the clones and the pool
 * @param request the request's method, path and body
 */
export async function heldRepoRoutes(board: Board, request: MoveRequest): Promise<[number, unknown] | undefined> {
  const released = await repoHoldRoute({ store: board.store, clones: board.settings.clones, origins: () => warmOrigins(board.settings.clones, board.now), wake: board.wake, view: () => queueView(board) }, request.method, request.path);
  return released ?? moveRoute(moveDepsOf(board), request);
}

/**
 * What the MCP routes act on (A11-476, A11-477): the tracker, the clock, the code host, and the repositories a bare `repo#n` is resolved against, the dependency sweep's when a test names them, else the reviewer gate's;
 * the pool's read of a run's terminal (A11-479) and its review by hand (HEY-5), when the pool has them; the address of the board's page (A11-480), from the exposure, as the terminal's is; and the host file a setting is read and set in (A11-504).
 */
export function mcpDepsOf(board: Board): McpRouteDeps {
  const { deps } = board;
  const { readPane, review } = board.pool;
  return { source: board.source, now: board.now, codeHost: deps.codeHost, repositories: async () => deps.repositories?.() ?? gateRepositories(deps.settings.clones),
    pageAddress: () => pageAddressOf(deps.exposure, deps.settings.uiPort), ...(readPane === undefined ? {} : { pane: readPane }), ...(review === undefined ? {} : { review }), ...hostReaderOf(deps), settings: settingKeysOf(board), ...limitNotesOf(board),
    say: (line) => void process.stderr.write(`ticket:serve: ${line}\n`),
    movedRepo: (repo) => movedRepoNamed(board.store.get(), repo), fileElsewhere: (movedTo, filing) => fileOnOwningBoard(owningDepsOf(board), movedTo, filing),
    unlinked: (blocker, waiter) => releaseUnlinked(board, blocker, waiter) };
}

/** The host's health as this board reads it, with its `pressure` when the board has a jobserver (HEY-143). */
function hostReaderOf({ pressure }: BoardDeps): Pick<McpRouteDeps, "host"> {
  return pressure === undefined ? {} : { host: () => readHost(defaultHostDeps(pressure)) };
}

/**
 * What the move of a moved repository's queued run acts on (HEY-138): the queue, the tracker, the pool's Remove and the owning board.
 *
 * @param board what holds them
 */
function moveDepsOf(board: Board): MoveRouteDeps {
  const { store, source, now, pool, wake } = board;
  return { store, source, now, remove: (key) => pool.remove(key), wake, owning: owningDepsOf(board) };
}

/**
 * How this board finds and reaches the board that owns a moved repository (HEY-138).
 *
 * @param board its settings name this instance's port and key file
 */
function owningDepsOf(board: Pick<Board, "settings">): OwningBoardDeps {
  return owningBoardDeps({ port: board.settings.port, keyPath: boardKeyPath(board.settings.stateDir) });
}

/** What the write route tells of the tracker's plan limit (A11-535), into `stateDir`'s record at `now`: a refused new ticket is reported in `needs_attention` at once, and a filed one ends the report. */
function limitNotesOf({ settings: { stateDir }, now }: Pick<Board, "settings" | "now">): Pick<McpRouteDeps, "noteRefused" | "noteFiled"> {
  return { noteRefused: (message) => noteRefused(stateDir, message, now()), noteFiled: () => noteFiled(stateDir) };
}

/** The repositories the board works in, as the reviewer gate names them (the clones' origins read first), or none when the gate does not load: a bare `repo#n` then names no repository, and the refusal says so. */
async function gateRepositories(clones: TicketSettings["clones"]): Promise<readonly string[]> {
  try {
    return reviewedRepositoriesOf(clones, await warmOrigins(clones));
  } catch (err) {
    void err; // a host without a loadable gate names its repositories nowhere else
    return [];
  }
}

/** What `atomaut mcp`'s `config` reads and sets a host setting through (A11-504): the host file and the queue file this board reads, and the Settings page's own view of them, read by the page's own `GET /api/settings`. */
function settingKeysOf(board: Board): NonNullable<McpRouteDeps["settings"]> {
  const { paths } = board;
  return { hostPath: paths.hostPath ?? hostFilePath(), ...(paths.queuePath === undefined ? {} : { queuePath: paths.queuePath }), exists: existsSync,
    view: async () => ((await readRoute(board, "GET", "/api/settings", new URLSearchParams())) as [number, View])[1] };
}

/** The routes that act on one queued run: amend, remove, retry, approve, respond, answer, start anyway, stop, close, dismiss, type into its pane, and apply or discard its edit; and a decision for its ticket, which needs no run. */
export async function queueActionRoute(board: Board, method: string, path: string, body: Json): Promise<[number, unknown] | undefined> {
  const { wake } = board;
  const action = /^\/api\/queue\/([A-Za-z0-9_-]+)\/(amend|remove|retry|approve|respond|talk|start-anyway|stop|close|dismiss|apply-edit|discard-edit|answer|decision|input)$/.exec(path);
  if (method === "POST" && action) {
    const [, key, verb] = action;
    const done = await queueActionOf({ board, verb, key, body });
    if (done !== undefined) return done;
    wake();
    return [200, queueView(board)];
  }
  return undefined;
}

/**
 * What one queued run's action does before the board's answer: the verbs that answer at once, the remove's refusal, and the retry's. Undefined when the run's own change is the one
 * left to make, and the route answers the queue's view. A person's decision appended to the ticket's Decisions with no run waiting on one (A11-467): the tracker is written, and the queue is not.
 * The pool's, like Dismiss: a queued run's ticket is put back before the run leaves the queue, and a run that is not queued is a 409 that says why, not a 200 over an unchanged run (HEY-107).
 * The pool's, like Respond: a parked run's workspace is closed first, a `wrong-repo` naming the organisation's repository is queued there, and a run that cannot be retried is a 409 that says why, not a 200 (A11-355).
 *
 * @param parts what the action acts on
 * @param parts.board the board the run is on
 * @param parts.verb the run's action, from the path
 * @param parts.key the run's key
 * @param parts.body the request's body
 */
async function queueActionOf({ board, verb, key, body }: Readonly<{ board: Board; verb: string; key: string; body: Json }>): Promise<[number, unknown] | undefined> {
  const { store, pool, now } = board;
  if (verb === "answer") return answerRoute(board, key, body);
  if (verb === "input") return paneInputRoute(pool.typeIntoPane, key, body);
  if (verb === "decision") return decisionRoute({ source: board.source, now, landed: (written) => store.set(decisionLanded(store.get(), written, now())) }, key, body);
  if (verb === "amend") store.set(amend(store.get(), key, validChange(body, ["model", "effort"])));
  const notRemoved = verb === "remove" ? await refusalOf(() => pool.remove(key)) : undefined;
  if (notRemoved !== undefined) return notRemoved;
  if (verb === "retry") { if (pool.retry === undefined) throw new Error("this board takes no retry"); try { await pool.retry(key); } catch (error) { return [409, { error: String((error as Error)?.message ?? error) }]; } }
  await queueMutationOf({ board, verb, key });
  return undefined;
}

/** Run `act`: the 409 that says why when it refuses, or undefined when it did what was asked. */
async function refusalOf(act: () => Promise<void>): Promise<[number, unknown] | undefined> {
  try {
    await act();
    return undefined;
  } catch (error) {
    return [409, { error: String((error as Error)?.message ?? error) }];
  }
}

/**
 * The Settings page's edits: a preview, a save and a restore of one file, each checked by the readers (`settings-edit.ts`). They sit beside the other
 * writes, so they are behind the instance's key and its same-origin refusal, and a file is named here by its kind, never by a path a request gives.
 */
export async function settingsEditRoute(board: Board, method: string, path: string, body: Json): Promise<[number, unknown] | undefined> {
  const edit = /^\/api\/settings\/(preview|save|restore)$/.exec(path);
  if (method !== "POST" || !edit) return undefined;
  const options = { hostPath: board.deps.hostPath ?? hostFilePath(), queuePath: board.deps.queuePath };
  const file = editFileOf(body.file);
  if (edit[1] === "restore") return [200, await restoreBackup(options, file)];
  const changes = changesOf(body.changes);
  if (edit[1] === "preview") return [200, await previewEdit(options, file, changes)];
  const confirmed = Array.isArray(body.confirmed) ? body.confirmed.map(String) : [];
  return [200, await saveEdit(options, file, changes, { base: String(body.base ?? ""), confirmed })];
}

/** The file a Settings edit names: the host file or the primary project's declaration, and no other. */
function editFileOf(value: unknown): EditFile {
  if (value === "host.json" || value === "project.json") return value;
  throw new Error("file must be host.json or project.json");
}

/**
 * A Grill on a ticket that holds an open decision, or a screen's behaviour to grill (A11-134), is a person's own choice (A11-257): the New ticket Grill in a terminal, with the ticket on the run.
 * The run files nothing; its answers are written into the ticket when it ends decided (`pool-board-runs.ts`). The ticket is read afresh and checked before the run is queued.
 *
 * @param board the board the request is queued on
 * @param body the request as the route was sent it
 */
export async function grillTicketRoute(board: Board, body: Json): Promise<[number, unknown]> {
  const { deps, settings, store, now, wake } = board;
  const key = String(body.key ?? "");
  const ticket = await grillTarget(board, key);
  const saved = readChoice(deps.choicePath);
  const { model, effort } = writerChoice({ settings, saved });
  store.set(queueWriter(store.get(), { id: `w${now().toString(36)}`, request: `Grill ${key}`, mode: "grill", placement: "auto", form: {}, model, effort, ticket: key,
    startedFrom: ticket.description }, now()));
  wake();
  return [200, writersViewOf(store.get())];
}

/**
 * The ticket a Grill names, as the tracker reads it now: a machine that names a writer and a terminal, a key that is a ticket's key, a ticket the tracker has, and one that holds
 * an open decision or a screen behaviour to grill. Throws naming the fault.
 *
 * @param board the board the tracker is read through
 * @param key the ticket the Grill names
 */
async function grillTarget(board: Board, key: string): Promise<Ticket> {
  const { settings, source } = board;
  if (settings.writer === null) throw new Error("this machine names no tickets.writer, so it writes no tickets: name one in the host file");
  if (settings.terminal === null) throw new Error("Grill needs a terminal: name tickets.terminal in the host file");
  if (!TICKET_KEY.test(key)) throw new Error(`key must be a ticket's key, such as A11-12, not ${key}`);
  const ticket = await source.read(key);
  if (ticket === null) throw new Error(`no ticket ${key}`);
  if (sectionsNeeded(ticket).length === 0) throw new Error(`${key} has no open decision and no screen behaviour to grill`);
  return ticket;
}

/**
 * The choices a new-ticket request's form made, each one checked: a repository the machine has, a priority the drafts may name, a ticket's key. The
 * fields left out are not requirements. Throws naming the field at fault.
 */
export function writerForm(body: Json, settings: TicketSettings): Readonly<Record<string, string | undefined>> {
  const text = (name: string): string | undefined => {
    if (body[name] === undefined || body[name] === "") return undefined;
    if (typeof body[name] !== "string") throw new Error(`${name} must be text`);
    return String(body[name]).trim() || undefined;
  };
  const repo = text("repo");
  if (repo !== undefined && !(repo in settings.clones)) throw new Error(`repo must be one of ${Object.keys(settings.clones).join(", ")}, not ${repo}`);
  const priority = text("priority");
  if (priority !== undefined && !(PRIORITIES as readonly string[]).includes(priority)) throw new Error(`priority must be one of ${PRIORITIES.join(", ")}, not ${priority}`);
  const parent = text("parent");
  if (parent !== undefined && !TICKET_KEY.test(parent)) throw new Error(`parent must be a ticket's key, such as A11-12, not ${parent}`);
  return Object.fromEntries(Object.entries({ project: text("project"), repo, goal: text("goal"), priority, parent }).filter(([, value]) => value !== undefined));
}

/**
 * The terminal's pairing code (A11-93): minted here, on the terminal's own machine, and handed to the page's service only for a paired browser that follows a worker link.
 *
 * @param board the board the code is minted for
 */
export async function terminalPairRoute(board: Board): Promise<[number, unknown]> {
  const { deps, settings } = board;
  if (deps.mintTerminal !== undefined) return [200, await deps.mintTerminal()];
  const machineName = await servedName(deps.exposure);
  return [200, await mintTerminalCode(settings, localTerminalPort(settings.terminal, machineName), { home: homedir(), read: readOrNull, request: fetch, timeoutMs: TERMINAL_PAIR_MS })];
}

/**
 * The queue's tickets: checked as the board checks them wherever it queues, then queued again on the request's choice, and answered as the queue's view with each ticket's choice.
 *
 * @param board the board the tickets are queued on
 * @param body the request as the route was sent it
 */
export async function queueRoute(board: Board, body: Json): Promise<[number, unknown]> {
  const { queueTickets } = board;
  const choice = validRunChoice(body);
  const keys = Array.isArray(body.keys) ? body.keys.map(String) : [];
  const taken = await checkedForQueue(board, keys);
  if (taken.refusal !== null) return [taken.refusal.status, { error: taken.refusal.error }];
  const choices = queueTickets(taken.tickets, choice, { plan: body.plan === true, again: true, keepExisting: body.keepExisting === true });
  return [200, { ...queueView(board), choices }];
}

/**
 * The tickets `keys` name, read as a queue route reads them, and the refusal {@link refuseTaken} gives, if any: what `POST /api/queue` and a writer run's queueing (A11-420) check alike.
 *
 * A PARENT IS QUEUED AS ITS OPEN SUB-ISSUES, never itself (A11-76, `refuseParents`). A page whose list was read before a parent's sub-issues existed still offers the parent's
 * checkbox, so Select all sends it, and a writer run that files an epic hands its parent over with its children: refusing the whole batch for that one key queued nothing (A11-429).
 * Each parent is replaced by its open sub-issues in the order `POST /api/queue-children` gives them, a sub-issue that is itself a parent by its own, and a key named twice is queued once.
 */
export async function checkedForQueue(board: Pick<Board, "settings" | "source" | "store" | "known" | "claimant">, keys: readonly string[]): Promise<TakenCheck> {
  const tickets: Ticket[] = [];
  const seen = new Set<string>();
  const add = async (key: string, of?: string): Promise<void> => {
    if (seen.has(key)) return;
    seen.add(key);
    const ticket = await queuedTicket(board, key, of);
    const children = ticket.children ?? [];
    if (children.length === 0) {
      tickets.push(ticket);
      return;
    }
    const order = childOrder(children, board.source.blockers ? await board.source.blockers(children) : null);
    for (const child of order.keys) await add(child, key);
  };
  for (const key of keys) await add(key);
  return refuseTaken(board, tickets);
}

/**
 * A parent is never queued itself (`queue.ts`'s `refuseParents`): this queues its open sub-issues in its place (A11-76). The parent is read afresh, so a sub-issue finished since the
 * list was read is not queued; one the list holds is not read again. The order is the tracker's blocking relations among them where it can say, or identifier order, which the answer's
 * note then names. A sub-issue that is itself a parent is left out, and named: its own row offers its children. One already on the queue keeps its place.
 *
 * @param board the board the sub-issues are queued on
 * @param body the request as the route was sent it
 */
export async function queueChildrenRoute(board: Board, body: Json): Promise<[number, unknown]> {
  const { queueTickets } = board;
  const choice = validRunChoice(body);
  const key = String(body.key ?? "");
  const children = await openChildren(board, key);
  const { tickets, nested, note } = await subIssueTickets(board, key, children);
  const taken = await refuseTaken(board, tickets);
  if (taken.refusal !== null) return [taken.refusal.status, { error: taken.refusal.error }];
  queueTickets(taken.tickets, choice, { plan: body.plan === true });
  const view: QueueChildrenView = { queue: queueView(board), keys: taken.tickets.map((ticket) => ticket.key), note: childrenNote(note, nested) };
  return [200, view];
}

/**
 * The first of `tickets` another instance holds, as the answer a queue route refuses with (A11-144, A11-168). A ticket in work with no run here is read again, with
 * its claim, and decided on what the tracker says now: one moved to Todo since the list was read, or claimed by this instance, is queued, with the copy just read. A tracker
 * that cannot be asked is a 503, never "taken": the board does not say another instance holds a ticket it could not read.
 */
async function refuseTaken(board: Pick<Board, "settings" | "source" | "store" | "known" | "claimant">, tickets: readonly Ticket[]): Promise<TakenCheck> {
  const checked: Ticket[] = [];
  for (const listed of tickets) {
    // Every ticket in work with no run here is read again, not only one the list marked taken: a list whose claims could not be read marked nothing, and the board does not
    // queue a ticket another instance may hold on a read that failed.
    if (holdsRun(board, listed.key) || !inWork(listed, board.settings.takenStates)) {
      checked.push(listed);
      continue;
    }
    const read = await readHolder(board.source, listed.key);
    if ("status" in read) return { refusal: read, tickets };
    rememberHolder(board, read.ticket, read.claimant);
    const state = takenState(read.ticket, board.settings.takenStates, read.claimant, board.claimant());
    if (state !== null && read.claimant !== undefined) return { refusal: { status: 409, error: takenRefusal(read.ticket.key, state, read.claimant) }, tickets };
    checked.push(read.ticket);
  }
  return { refusal: null, tickets: checked };
}

/**
 * The ticket and its latest claim as the tracker says them now, or the 503 a queue route answers with when it cannot be asked. A ticket the tracker has none of throws as
 * `queuedTicket` does, so a route's own error handling words it.
 */
async function readHolder(source: TicketSource, key: string): Promise<Readonly<{ ticket: Ticket; claimant: string | undefined }> | Refusal> {
  let ticket: Ticket | null;
  try {
    ticket = await source.read(key);
  } catch (err) {
    return unreadable(key, err);
  }
  if (ticket === null) throw new Error(`no ticket ${key}`);
  try {
    return { ticket, claimant: source.claims === undefined ? undefined : (await source.claims([key])).get(key) };
  } catch (err) {
    return unreadable(key, err);
  }
}

/** The 503 a queue route answers with when the tracker cannot say who holds a ticket. */
const unreadable = (key: string, err: unknown): Refusal => ({ status: 503, error: `could not ask the tracker who holds ${key}: ${String((err as Error)?.message ?? err)}` });

/** Keep what the tracker just said of `ticket` and its latest claim, so the list and the queue routes after it decide on the same copy. */
function rememberHolder({ known }: Pick<Board, "known">, ticket: Ticket, claimant: string | undefined): void {
  known.tickets.set(ticket.key, ticket);
  if (claimant === undefined) known.claims.delete(ticket.key);
  else known.claims.set(ticket.key, claimant);
}

/**
 * The answer's note: the tracker's note on the order, and the parents left out of the queue and why, joined, or null when there is neither.
 *
 * @param note the tracker's note on the order
 * @param nested the sub-issues that are themselves parents
 */
function childrenNote(note: string | null, nested: readonly string[]): string | null {
  const left = nested.length === 0 ? null : `${nested.join(", ")} ${nested.length === 1 ? "is itself a parent" : "are themselves parents"}, so not queued: queue ${nested.length === 1 ? "its" : "their"} children from ${nested.length === 1 ? "its" : "their"} own row`;
  return [note, left].filter((part) => part !== null).join("; ") || null;
}

/**
 * The saved choice with the parts the request names changed. Only the part named is changed, so two pages open at once cannot undo each other's other half.
 *
 * @param board the board the choice is saved on
 * @param body the request as the route was sent it
 */
export async function choiceRoute(board: Board, body: Json): Promise<[number, unknown]> {
  const { deps } = board;
  const change = validChange(body, ["model", "effort", "planModel", "planEffort", "writerModel", "writerEffort"]);
  if (Object.keys(change).length === 0) throw new Error("name a model or an effort to change");
  const choice = applyChange(readChoice(deps.choicePath), change);
  writeChoice(deps.choicePath, choice);
  const view: ChoiceView = { choice };
  return [200, view];
}

/**
 * A change to a run's model or effort, or to the settings', names only what it changes, and each part is held to the rules queueing uses.
 * `parts` are the ones this change may name: a queued run has no planning choice of its own to change.
 */
function validChange<P extends keyof SavedChoice>(body: Json, parts: readonly P[]): Partial<Pick<SavedChoice, P>> {
  const named = parts.filter((part) => body[part] !== undefined).map((part) => [part, String(body[part])] as const);
  for (const [part, value] of named) CHOICE_PARTS[part](value);
  return Object.fromEntries(named) as Partial<Pick<SavedChoice, P>>;
}

/** The name the exposure answers to on this machine, or null when it has none: an exposure that serves nothing is not asked. */
async function servedName(exposure: Exposure | undefined): Promise<string | null> {
  return exposure === undefined || exposure.ports() === null ? null : exposure.machineName();
}

/** The choice with `change` made to it. A writer part changed to "" is cleared, so the file names no value for it again. */
function applyChange(choice: SavedChoice, change: Partial<SavedChoice>): SavedChoice {
  const { writerModel, writerEffort, ...kept } = { ...choice, ...change };
  return { ...kept, ...(writerModel ? { writerModel } : {}), ...(writerEffort ? { writerEffort } : {}) };
}

/** Written beside the file and renamed over it, so the request thread, which reads it for `/api/config`, never reads half of it (A11-282). */
function writeChoice(path: string, choice: SavedChoice): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.next`, `${JSON.stringify(choice)}\n`);
  renameSync(`${path}.next`, path);
}

function validRunChoice(body: Json): RunChoice {
  const model = String(body.model ?? "");
  const effort = String(body.effort ?? "");
  checkModel(model);
  checkEffort(effort);
  return { model, effort };
}

function checkEffort(effort: string): void {
  if (!EFFORTS.includes(effort)) throw new Error(`effort must be one of ${EFFORTS.join(", ")}`);
}

function checkModel(model: string): void {
  if (!MODELS.includes(model)) throw new Error(`model must be one of ${MODELS.join(", ")}`);
}

/**
 * The label the tracker block names the instance's tickets by (`tickets.providers.tracker.ticketLabel`), or null when it names none.
 * @param settings the board's settings
 */
export function trackerLabelOf(settings: TicketSettings): string | null {
  const label = settings.providers.blocks.tracker.settings.ticketLabel?.value;
  return typeof label === "string" && label.trim() !== "" ? label.trim() : null;
}
