// @ts-check
/**
 * The instance's reads (A11-282): its GET routes, the views they answer, and how a request is let in, over a `ReadBoard` that both of the instance's threads can make.
 *
 * THE READS ARE ANSWERED ON THE REQUEST THREAD. The instance's board thread runs the pool, whose `gh`, `git` and `herdr` calls are synchronous, so a read answered there waits on
 * every one of them. The request thread (`request-thread.ts`) makes a `ReadBoard` over the latest board snapshot (`board-thread.ts`) and answers these routes itself; the board
 * thread's `createBoard` (`server.ts`) makes one over its live queue and pool, so `createBoard(...).api` answers them exactly as before.
 *
 * SO THIS MODULE IMPORTS NOTHING OF THE POOL AT RUN TIME, and nothing that spawns synchronously on a read but the exceptions `request-thread-guard.test.ts` lists, as it walks what
 * this imports. The view types keep their names, and `server.ts` exports them again, because the UI's client names them there.
 */
import type { IncomingMessage, ServerResponse } from "node:http";

import type { TicketSource } from "../plugins/contracts/tracker.types.ts";
import type { ScopePage, Ticket } from "../plugins/contracts/tracker-records.types.ts";
import { hasFeatures } from "../plugins/has-features.ts";
import type { Offering } from "../plugins/has-features.types.ts";
import { API_BODY_BYTES, isSameSecret as sameSecret, readJson, refusal, sendJson, sendJsonFor } from "./board-routes/local-http.ts";
import type { Json } from "./board-routes/local-http.types.ts";
import { ciDaysPath, readCiWeeks } from "./ci-spend/ledger.ts";
import { hostFilePath } from "./jobserver/ticket-state-directory.ts";
import { outcomesAnswer } from "./outcomes/route.ts";
import { flakesPath, flakesViewOf } from "./pull-reading/flakes.ts";
import { interventionsView } from "./queue/interventions.ts";
import type { Queue } from "./queue/queue-entries-and-outcomes.ts";
import { writerStatus } from "./queue/queue-entries-and-outcomes.ts";
import { isTicketWriter } from "./queue/writer-modes.ts";
import type { TicketWriterRun } from "./queue/writer-modes.types.ts";
import { queueEntryView, queueView, shownWriter } from "./queue-view/queue-view.ts";
import type { AnswerKeyedOptions, AnswerRouteOptions, BodyRouteCall, DeniedAnswer, PickView, ProjectView, QueryRouteCall, ReadBoard, ReadSeams, TakenMark, TicketsPageView } from "./read-routes.types.ts";
import { readChoice } from "./read-routes/saved-choice.ts";
import { readinessRoute } from "./readiness/scores/route.ts";
import { terminalRunOf } from "./remote-access/terminal-pair.ts";
import type { TerminalRun } from "./remote-access/terminal-pair.types.ts";
import { publisherStateOf, reviewerStateOf } from "./reviewer-port/concern-states.ts";
import { PRIORITIES } from "./run-filing/writer.ts";
import type { TicketSettings } from "./settings/index.types.ts";
import { EFFORTS, maxSourceAt, MODELS, readSettingsView } from "./settings-view/settings-read.ts";
import { pickEmptyText, pickLabel } from "./ticket-picking/pick-scope.ts";
import { isInWork, takenState } from "./ticket-picking/pick-taken.ts";
import { suggestionView } from "./ticket-picking/suggest-model.ts";
import { unroutedWaitsRoute } from "./unrouted-waits/state.ts";
export type { QueueListEntry, QueueView } from "./queue-view/queue-view.ts";
export type { QueueEntryView, RunDetailEntry } from "./queue-view/queue-view.types.ts";
export { readChoice } from "./read-routes/saved-choice.ts";
export type { SavedChoice } from "./read-routes/saved-choice.types.ts";
export { trackerReads } from "./read-routes/tracker-reads.ts";



/**
 * Answers one request as the instance does on either thread: a request from another host or origin is refused, one without the key is a 401, and a route that throws is a 400 with
 * its sentence. The caller answers a 500 when this itself fails. `request` and `response` are the request and where its answer goes, `port` is the instance's port, `key` its key, and `api` the route table.
 */
export async function answerKeyed(request: IncomingMessage, response: ServerResponse, { port, key, api }: AnswerKeyedOptions): Promise<void> {
  const denied = deniedAnswer(request, port, key);
  if (denied !== null) return sendJson(response, denied.status, { value: { error: denied.error } });
  return answerRoute(request, response, { port, api });
}

/** The refusal of `request` on `port`, with `key` as the instance's key: its status and its sentence, or null when the request may go on. */
function deniedAnswer(request: IncomingMessage, port: number, key: string): DeniedAnswer | null {
  const refused = refusal(request, port);
  if (refused !== null) return { status: 403, error: refused };
  if (!hasKey(request, key)) return { status: 401, error: "this is an atomaut instance, which serves no page and answers only to its key: open the board with atomaut ticket:ui" };
  return null;
}

/** The answer of a request that passed the checks: the route's answer as it gives it, or a 400 with the sentence of what threw. `request`, `response`, `port` and `api` are as `answerKeyed` takes them. */
async function answerRoute(request: IncomingMessage, response: ServerResponse, { port, api }: AnswerRouteOptions): Promise<void> {
  const url = new URL(request.url ?? "/", `http://127.0.0.1:${port}`);
  try {
    const [status, value] = await api(request.method ?? "GET", url.pathname, { body: await bodyOf(request), query: url.searchParams });
    sendJsonFor(request, response, { status, value });
  } catch (error) {
    sendJson(response, 400, { value: { error: String((error as Error)?.message ?? error) } });
  }
}

/** The body of `request`: a POST's JSON, read within the size limit, and `{}` for any other method. */
async function bodyOf(request: IncomingMessage): Promise<Json> {
  return request.method === "POST" ? await readJson(request, API_BODY_BYTES) : {};
}

/** Whether the request carries the instance's key in its `x-ticket-token` header, where `request` is the one read and `key` the instance's key. A cookie is never read. */
export function hasKey(request: Pick<IncomingMessage, "headers">, key: string): boolean {
  const header = request.headers["x-ticket-token"];
  return header !== undefined && sameSecret(String(header), key);
}

/** Whether a board plans a ticket first: `settings` names a planner and a plan, and `source` can take the plan it writes. */
export const doesPlan = (settings: Pick<TicketSettings, "planner" | "plan">, source: Pick<TicketSource, "attachPlan">): boolean =>
  settings.planner !== null && settings.plan !== null && source.attachPlan !== undefined;

/** Whether the queue of `store` holds a run for the ticket `key`, in any phase. */
export const hasRun = ({ store }: Pick<ReadBoard, "store">, key: string): boolean => store.get().entries.some((entry) => entry.ticket.key === key);

/** What `/api/writer` answers, and every route that changes a new-ticket request. */
export type WritersView = ReturnType<typeof writersViewOf>;

/** What `/api/config` answers: the board's choices and capabilities. The UI's client names this type, so a field renamed here fails its `tsc`. */
export type ConfigView = Awaited<ReturnType<typeof configView>>;

/**
 * `POST /api/readiness` (A11-443), from `board`'s own copies of the page's tickets, answered with the request's `method`, `path` and `body`. The request thread answers it itself, so the poll never carries every listed ticket's copy to the board thread,
 * whose `known` a forwarded call replaces while others are under way (`answerCall`). `undefined` for any other request, or a board with no scorer.
 *
 * @param board the board the answer is read from
 * @param request the request, with its method, path and body
 * @param request.method the request's method
 * @param request.path the request's path
 * @param request.body the request's parsed body
 */
export function readinessAnswer(board: Pick<ReadBoard, "settings" | "known" | "readiness">, request: BodyRouteCall): [number, unknown] | undefined {
  if (board.readiness === undefined) return undefined;
  const { method, path, body } = request;
  return readinessRoute({ on: board.settings.readiness === true, readiness: board.readiness, known: board.known.tickets }, { method, path, body });
}

/**
 * The GET routes: the board's config, the Pick lists, the queue and the new-ticket requests. `undefined` when no route here names the request.
 *
 * @param board the board being read
 * @param request the request, with its method, path and query string
 * @param request.method the request's method
 * @param request.path the request's path
 * @param request.query the request's query
 * @returns the answer, or `undefined` when no route names the request
 */
export async function readRoute(board: ReadBoard, request: QueryRouteCall): Promise<[number, unknown] | undefined> {
  const { method, path, query } = request;
  const seams: ReadSeams = { board, method, path, query };
  return await pageReads(seams) ?? await scopeReads(seams) ?? await listingReads(seams) ?? await queueReads(seams) ?? await pageTailReads(seams) ?? await ledgerReads(seams);
}


/**
 * The page's own reads: its config, settings and plugins, the empty Pick list and the people who hold tickets. The Plugins section is its own call (A11-163): a plugin's checks run programs, and the rest of the page must not wait on them or fail with them; `?check` asks for fresh checks (A11-270).
 *
 * @param seams the board and the request
 * @returns the answer, or `undefined` for a request no route here names
 */
async function pageReads(seams: ReadSeams): Promise<[number, unknown] | undefined> {
  const { board, method, path, query } = seams;
  if (method === "GET" && path === "/api/config") return [200, await configView(board)];
  if (method === "GET" && path === "/api/settings") return [200, await settingsRead(board)];
  if (method === "GET" && path === "/api/plugins") return [200, await board.plugins.read({ check: query.has("check") })];
  if (method === "GET" && path === "/api/pick") return pickRead(board);
  if (method === "GET" && path === "/api/people") return peopleRead(board);
  return undefined;
}

/**
 * The read-only Settings page: each file read fresh, so a refusal names its field, and the instance's own queue and choice (A11-131).
 *
 * @param board the board being read
 * @returns the Settings view
 */
async function settingsRead(board: ReadBoard): Promise<unknown> {
  const { settings, store, paths } = board;
  return readSettingsView({ hostPath: paths.hostPath ?? hostFilePath(), settings, queuePath: paths.queuePath, queueMax: store.get().max,
    choicePath: paths.choicePath, ...(paths.pluginRecord !== undefined && { pluginRecord: paths.pluginRecord }), ...(board.problems !== undefined && { problems: board.problems }) });
}

/**
 * What an empty Pick list says. Asked only by a Pick view whose list came back empty, so the name of the key's person costs a request only then. A tracker that cannot say whose key it is, or cannot be asked, leaves the text saying "you": the empty list still names its setting.
 *
 * @param board the board being read
 * @returns the Pick view
 */
async function pickRead(board: ReadBoard): Promise<[number, unknown]> {
  const { settings, source } = board;
  const user = settings.pick === "assigned" && hasFeatures(source, "viewer") ? await viewerOrNull(source) : null;
  const view: PickView = { empty: pickEmptyText(settings.pick, user) };
  return [200, view];
}

/**
 * Who the tracker says the key's person is, or null where it cannot say or the question fails.
 * @param source the tracker whose viewer is asked
 */
async function viewerOrNull(source: Offering<TicketSource, "viewer">): Promise<Awaited<ReturnType<NonNullable<TicketSource["viewer"]>>> | null> {
  try {
    return await source.viewer();
  } catch {
    return null;
  }
}

/**
 * Who holds the open tickets, or the 404 saying this instance counts nobody separately.
 *
 * @param board the board being read
 * @returns the answer
 */
async function peopleRead(board: ReadBoard): Promise<[number, unknown]> {
  if (!board.scopesOnDemand()) return [404, { error: "this instance lists every ticket it has at once, so it counts nobody separately" }];
  return [200, await board.whoHolds()];
}
/**
 * The reads of a scope read on its own: the Assignee row's page of tickets, and the tracker's projects and the picker's page of them (A11-378).
 *
 * @param seams the board and the request
 * @returns the answer, or `undefined` for a request no route here names
 */
async function scopeReads(seams: ReadSeams): Promise<[number, unknown] | undefined> {
  const { board, method, path, query } = seams;
  if (method === "GET" && path === "/api/tickets" && query.has("assignee")) return assigneePageRead(board, query);
  if (method === "GET" && path === "/api/projects") return projectsRead(board);
  if (method === "GET" && path === "/api/tickets" && query.has("project")) return projectPageRead(board, query);
  return undefined;
}

/**
 * One page of the scope the Assignee row chose, with the cursor of the next: Anyone and Unassigned can hold thousands of tickets, past what one answer carries.
 *
 * @param board the board being read
 * @param query the request's query
 * @returns the page, or the 404 saying a scope is not read on its own
 */
async function assigneePageRead(board: ReadBoard, query: URLSearchParams): Promise<[number, unknown]> {
  const { source } = board;
  if (!board.scopesOnDemand() || !hasFeatures(source, "scoped")) return [404, { error: "this instance lists every ticket it has at once, so a scope is not read on its own" }];
  return [200, await pageView(board, await source.scoped(query.get("assignee") ?? "", query.get("after")))];
}

/**
 * The tracker's projects, or the 404 saying this instance does not read a project at a time.
 *
 * @param board the board being read
 * @returns the answer
 */
async function projectsRead(board: ReadBoard): Promise<[number, unknown]> {
  const { source } = board;
  if (!board.isProjectsOnDemand() || !hasFeatures(source, "projects")) return [404, { error: "this instance does not read a project at a time: its list is tickets.pick's, or its tracker cannot list projects" }];
  const projects: readonly ProjectView[] = await source.projects();
  return [200, projects];
}

/**
 * One page of the project the picker chose (A11-378), with the cursor of the next.
 *
 * @param board the board being read
 * @param query the request's query
 * @returns the page, or the 404 saying a project is not read at a time
 */
async function projectPageRead(board: ReadBoard, query: URLSearchParams): Promise<[number, unknown]> {
  const { source } = board;
  if (!board.isProjectsOnDemand() || !hasFeatures(source, "projectPage")) return [404, { error: "this instance does not read a project at a time: its list is tickets.pick's, or its tracker cannot list projects" }];
  return [200, await pageView(board, await source.projectPage(query.get("project") ?? "", query.get("after")))];
}

/**
 * The reads of what the board lists: the workspace's search, the key's own tickets and the parents of the listed ones.
 *
 * @param seams the board and the request
 * @returns the answer, or `undefined` for a request no route here names
 */
async function listingReads(seams: ReadSeams): Promise<[number, unknown] | undefined> {
  const { board, method, path, query } = seams;
  if (method === "GET" && path === "/api/search") return searchRead(board, query);
  if (method === "GET" && path === "/api/tickets") return listedTicketsRead(board);
  if (method === "GET" && path === "/api/parents") return parentsRead(board);
  return undefined;
}

/**
 * The whole workspace's open tickets that match, whoever holds them and whatever their project (A11-378). `closed=1` (A11-476) finds completed, canceled and duplicate tickets too, for a person's session that checks whether work was already done. They are known to the board as a listed ticket is, so one can be queued.
 *
 * @param board the board being read
 * @param query the request's query
 * @returns the tickets found, or the 404 saying the tracker cannot search
 */
async function searchRead(board: ReadBoard, query: URLSearchParams): Promise<[number, unknown]> {
  const { source } = board;
  if (!board.searchable() || !hasFeatures(source, "search")) return [404, { error: "this instance's tracker cannot search, so the Pick view filters only the tickets it lists" }];
  const found = await source.search(query.get("q") ?? "", query.get("closed") === "1" ? { closed: true } : {});
  const page = await pageView(board, { tickets: found, next: null });
  return [200, page.tickets];
}

/**
 * The key's own tickets, each known to the board from here, so it can be queued, with the claim of an in-work one read.
 *
 * @param board the board being read
 * @returns the tickets, each with `taken` where it holds
 */
async function listedTicketsRead(board: ReadBoard): Promise<[number, unknown]> {
  const { source, known } = board;
  const tickets = await source.assigned();
  known.tickets = new Map(tickets.map((ticket) => [ticket.key, ticket]));
  known.claims = new Map();
  await readClaims(board, tickets);
  return [200, tickets.map((ticket) => withTaken(board, ticket))];
}

/**
 * The parents of the listed tickets that are not listed themselves, so the Pick list can nest under them whatever scope it shows. One the tracker cannot read is left out, and its children stand on their own.
 *
 * @param board the board being read
 * @returns the parents read
 */
async function parentsRead(board: ReadBoard): Promise<[number, unknown]> {
  const { source, known } = board;
  const missing = [...new Set(known.tickets.values().toArray().flatMap((t) => (t.parent && !known.tickets.has(t.parent) ? [t.parent] : [])))];
  const read = await Promise.allSettled(missing.map((key) => source.read(key)));
  return [200, read.flatMap((r) => (r.status === "fulfilled" && r.value !== null ? [r.value] : []))];
}
/**
 * The queue's view and one run's view on it.
 *
 * @param seams the board and the request
 * @returns the answer, or `undefined` for a request no route here names
 */
async function queueReads(seams: ReadSeams): Promise<[number, unknown] | undefined> {
  const { board, method, path } = seams;
  if (method === "GET" && path === "/api/queue") return [200, queueView(board)];
  const run = method === "GET" ? /^\/api\/queue\/([A-Za-z0-9_-]+)$/.exec(path) : null;
  if (run !== null) {
    const view = queueEntryView(board, decodeURIComponent(run[1]));
    return view === null ? [404, { error: `no run ${run[1]} on the queue` }] : [200, view];
  }
  return undefined;
}

/**
 * The writer's requests, the instance's health and the person-interventions -- `/api/health` is the loop's (A11-257, A11-282), so they are their own route, beside the POST that records
 * a fix -- and the sweep's last reading of `unrouted-human-wait` (A11-461), read from its file on this thread, so it is answered while the board thread is held.
 *
 * @param seams the board and the request
 * @returns the answer, or `undefined` for a request no route here names
 */
async function pageTailReads(seams: ReadSeams): Promise<[number, unknown] | undefined> {
  const { board, method, path } = seams;
  if (method === "GET" && path === "/api/writer") return [200, writersViewOf(board.store.get())];
  if (method === "GET" && path === "/api/health" && board.health !== undefined) return [200, board.health()];
  if (method === "GET" && path === "/api/interventions") return [200, interventionsView(board.store.get(), (board.now ?? Date.now)())];
  if (method === "GET" && path === "/api/unrouted-waits") return unroutedWaitsRoute(board.paths.queuePath, method, path);
  return undefined;
}

/**
 * The tests that flaked three times in seven days (A11-300), read from the flake log in the board's state -- the chairman's session files a ticket for each -- the CI weeks spent, the outcome rollups of a window (A11-430), by model and effort, repository and label, priced at the host file's prices as they are now, and the queue footer's suggestion: the model and effort it suggests for the selected tickets (A11-435), from the outcome log, advisory, so it changes nothing; a key the page has not listed has no kind, and no suggestion.
 *
 * @param seams the board and the request
 * @returns the answer, or `undefined` for a request no route here names
 */
async function ledgerReads(seams: ReadSeams): Promise<[number, unknown] | undefined> {
  const { board, method, path, query } = seams;
  const { settings, paths } = board;
  if (method === "GET" && path === "/api/flakes") return [200, flakesViewOf(flakesPath(board.settings.stateDir), (board.now ?? Date.now)())];
  if (method === "GET" && path === "/api/ci-weeks") return [200, await readCiWeeks(ciDaysPath(settings.stateDir), (board.now ?? Date.now)())];
  if (method === "GET" && path === "/api/outcomes") return outcomesAnswer({ stateDir: settings.stateDir, hostPath: paths.hostPath ?? hostFilePath(), now: (board.now ?? Date.now)() }, query);
  if (method === "GET" && path === "/api/suggestion") return suggestionRead(board, query);
  return undefined;
}

/** The queue footer's suggestion for the `keys` the page lists, from `board`'s known tickets, read from the `query`: advisory, so it changes nothing. */
function suggestionRead(board: Pick<ReadBoard, "settings" | "known">, query: URLSearchParams): [number, unknown] {
  const { settings, known } = board;
  const keys = (query.get("keys") ?? "").split(",").filter((key) => key !== "");
  const tickets = keys.map((key) => known.tickets.get(key));
  const listed = tickets.every((ticket) => ticket !== undefined) ? tickets.filter((ticket) => ticket !== undefined) : [];
  return [200, suggestionView({ stateDir: settings.stateDir, tickets: listed, clones: Object.keys(settings.clones), minSample: settings.suggestMinSample })];
}

/**
 * The board's choices and capabilities, as `/api/config` answers them, for the `board` being read. `pickDefault` is the Assignee filter's first choice: the key's own tickets, or every open one.
 * `pickOpen` is what Anyone reads as in the count. `viewer` is the key's person, or null while the tracker cannot say: an instance that sends it names assignees, one that does not is older.
 * The Tickets page asks for readiness scores only while `tickets.readiness` is on (A11-443).
 */
async function configView(board: ReadBoard) {
  const { settings, store, plans, paths } = board;
  const update = board.update();
  return { models: MODELS, efforts: EFFORTS, choice: readChoice(paths.choicePath), max: store.get().max, maxSource: maxSourceAt(paths.queuePath, paths.hostPath ?? hostFilePath()), hostMax: settings.max, terminal: await board.terminalAddress(), plan: settings.plan, planner: plans,
    publish: settings.publish !== null, publisher: publisherStateOf(settings), reviewer: board.pool.reviewerState?.() ?? reviewerStateOf(settings, null), pick: pickLabel(settings.pick), pickDefault: settings.pick === "assigned" ? "you" : "anyone", scopes: board.scopesOnDemand(),
    pickOpen: settings.pick === "assigned" ? "open" : pickLabel(settings.pick), viewer: await board.whoAmI(), projects: board.isProjectsOnDemand(), search: board.searchable(),
    writer: settings.writer !== null, writerDefault: settings.writer === null ? null : { model: settings.writer.model, effort: settings.writer.effort },
    writerGrill: settings.terminal !== null, repos: Object.keys(settings.clones), priorities: PRIORITIES, version: update.version, updateNote: update.note,
    readiness: settings.readiness === true };
}

/** The new-ticket requests, each with its status, as the page shows them, read from `queue`. */
export function writersViewOf(queue: Queue) {
  return { runs: (queue.writers ?? []).filter(isTicketWriter).map(writerViewOf) };
}

/** A new-ticket request as the page shows it: its status, and the tickets it filed, each with its key and address (A11-135). `run` is the request. */
function writerViewOf(run: TicketWriterRun) {
  return { ...shownWriter(run), status: writerStatus(run) };
}

/**
 * A `ticket`, as the page is sent it, with `taken` where another instance holds it (A11-144, A11-168): the tracker shows it in a taken state and its latest claim, as `board` last read it, names another instance. A ticket this instance holds a run for is never taken. Pick shows the state and does not let the ticket be queued here.
 */
function withTaken<T extends Ticket>(board: Pick<ReadBoard, "settings" | "store" | "known" | "claimant">, ticket: T): T & TakenMark {
  const isHeld = hasRun(board, ticket.key);
  const state = isHeld ? null : takenState(ticket, { takenStates: board.settings.takenStates, claimant: board.known.claims.get(ticket.key), self: board.claimant() });
  return state === null ? ticket : { ...ticket, taken: state };
}

/**
 * Read the claim of each of `tickets` a claim could matter for: in a taken state, with no run here. The answer replaces what `board` kept for them. A source with no
 * `claims` answers none, so none is taken; one that cannot be asked leaves none of these taken either, since a claim the board could not read is not another instance's.
 * The queue route reads again before it refuses anything.
 */
async function readClaims(board: Pick<ReadBoard, "settings" | "source" | "store" | "known">, tickets: readonly Ticket[]): Promise<void> {
  const keys = forgetClaims(board, tickets);
  const { source } = board;
  if (keys.length === 0 || !hasFeatures(source, "claims")) return;
  await answerClaims(board, source, keys);
}

/** The keys of `tickets` that a claim could matter for, whose claims `board` forgets first so that they are read again. */
function forgetClaims(board: Pick<ReadBoard, "settings" | "store" | "known">, tickets: readonly Ticket[]): string[] {
  const keys = tickets.filter((ticket) => !hasRun(board, ticket.key) && isInWork(ticket, board.settings.takenStates)).map((ticket) => ticket.key);
  for (const key of keys) board.known.claims.delete(key);
  return keys;
}

/** Sets in `board`'s known claims the claimant each of `keys` has, as `source` says; a failure is said on stderr and leaves none taken. */
async function answerClaims(board: Pick<ReadBoard, "known">, source: Offering<TicketSource, "claims">, keys: string[]): Promise<void> {
  try {
    const claims = await source.claims(keys);
    for (const [key, claimant] of claims) board.known.claims.set(key, claimant);
  } catch (error) {
    process.stderr.write(`ticket:serve: the tracker could not say who claimed the in-work tickets, so none is shown as taken: ${String((error as Error)?.message ?? error)}\n`);
  }
}

/** A page of tickets as `board`'s page is sent it: each is known to the board, as a listed ticket is, so it can be queued, and the claim of an in-work one is read. `page` is the scope's page. */
async function pageView(board: Pick<ReadBoard, "settings" | "source" | "store" | "known" | "claimant">, page: ScopePage): Promise<TicketsPageView> {
  for (const ticket of page.tickets) board.known.tickets.set(ticket.key, ticket);
  await readClaims(board, page.tickets);
  return { ...page, tickets: page.tickets.map((ticket) => withTaken(board, ticket)) };
}

/**
 * Whether the run that holds the terminal a worker link names has ended, as `board` holds it (A11-129). The page's service asks this before it sends
 * a paired browser on, and a board with no terminal names none. The `body` carries the worker `link`.
 */
export async function terminalRunFor(board: Pick<ReadBoard, "terminalAddress" | "store">, body: Json): Promise<TerminalRun> {
  const template = await board.terminalAddress();
  const link = typeof body.link === "string" ? body.link : "";
  return template === null ? { state: "unknown" } : terminalRunOf(board.store.get(), template, link);
}
