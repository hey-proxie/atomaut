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

import { withoutKeys } from "../lib/values/without-keys.ts";
import { API_BODY_BYTES, isSameSecret as sameSecret, readJson, refusal, sendJson, sendJsonFor } from "./board-routes/local-http.ts";
import type { Json } from "./board-routes/local-http.types.ts";
import { ciDaysPath, readCiWeeks } from "./ci-spend/ledger.ts";
import { hostFilePath } from "./jobserver/ticket-state-directory.ts";
import { outcomesAnswer } from "./outcomes/route.ts";
import { flakesPath, flakesViewOf } from "./pull-reading/flakes.ts";
import { interventionsView } from "./queue/interventions.ts";
import { mendedResult } from "./queue/mended-request.ts";
import type { MendableRun } from "./queue/mended-request.types.ts";
import { type Queue, writerStatus } from "./queue/queue-entries-and-outcomes.ts";
import { isTicketWriter } from "./queue/writer-modes.ts";
import type { TicketWriterRun } from "./queue/writer-modes.types.ts";
import { queueEntryView, queueView, shownWriter } from "./queue-view/queue-view.ts";
import type { AnswerKeyedOptions, AnswerRouteOptions, BodyRouteCall, DeniedAnswer, QueryRouteCall, ReadBoard, ReadSeams } from "./read-routes.types.ts";
import { pageReads } from "./read-routes/page-reads.ts";
import { listingReads, scopeReads } from "./read-routes/ticket-lists.ts";
import { readinessRoute } from "./readiness/scores/route.ts";
import { terminalRunOf } from "./remote-access/terminal-pair.ts";
import type { TerminalRun } from "./remote-access/terminal-pair.types.ts";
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

/** What `/api/writer` answers, and every route that changes a new-ticket request. */
export type WritersView = ReturnType<typeof writersViewOf>;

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

/** The new-ticket requests, each with its status, as the page shows them, read from `queue`. */
export function writersViewOf(queue: Queue) {
  const runs = (queue.writers ?? []).filter(isTicketWriter);
  return { runs: runs.map((run) => writerViewOf(run, runs)) };
}

/** A new-ticket request as the page shows it: its status, and the tickets it filed, each with its key and address (A11-135). `run` is the request, one of `runs`. One a retry mended shows as done with the retry's result, and names the retry as `mendedBy` (HEY-691). */
function writerViewOf(run: TicketWriterRun & MendableRun, runs: readonly TicketWriterRun[]) {
  const shown = withoutKeys(shownWriter(run), "mended", "retriedBefore");
  const mended = mendedResult(run, runs);
  if (mended === undefined) return { ...shown, status: writerStatus(run) };
  const { by, ...result } = mended;
  return { ...shown, ...result, status: "done" as const, mendedBy: by };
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
