/**
 * The route table: each request is answered by the first route group that names its method and path, and a path none names is a 404.
 */
import { PluginCommandRefusalError } from "../../plugins/management/manage/refusal.ts";
import { afterMergeRoute } from "../after-merge/route.ts";
import { filingsRoute, filingsWithTriageRoute } from "../board-filing/route.ts";
import type { Answer, FilingsBoard } from "../board-filing/route.types.ts";
import { reopenRoute } from "../board-filing/route/reopen.ts";
import { budgetRoute } from "../board-routes/budget-route.ts";
import type { Json } from "../board-routes/local-http.types.ts";
import { mcpRoutes } from "../board-routes/mcp-routes.ts";
import { boardSignalsRoute } from "../board-signals/route.ts";
import { checkHereRoute } from "../check-here/routes.ts";
import { hostFilePath } from "../jobserver/ticket-state-directory.ts";
import { boardWrites } from "../outside-calls/person-writes.ts";
import { onceSaved } from "../queue-store/store.ts";
import type { SavingStore } from "../queue-store/store.types.ts";
import { queueView } from "../queue-view/queue-view.ts";
import { readinessAnswer, readRoute, terminalRunFor } from "../read-routes.ts";
import { moveRoute } from "../repo-holds/move-route.ts";
import type { MoveRequest } from "../repo-holds/move-route.types.ts";
import { repositoryHoldRoute } from "../repo-holds/release-route.ts";
import { lessonsRoute } from "../retro/lessons-route.ts";
import { realOriginRun, warmOrigins } from "../reviewer-port/reviewer-port/clone-repositories.ts";
import { sessionAnswerRoute } from "../session-asks/session-answers.ts";
import { sessionAsksRoute } from "../session-asks/session-asks.ts";
import { isObject } from "../settings-view/json-value.ts";
import { SecretRefusalError } from "../settings-view/secrets.ts";
import { previewEdit, restoreBackup, saveEdit } from "../settings-view/settings-edit.ts";
import type { Change, EditFile } from "../settings-view/settings-edit.types.ts";
import { maxRoute, pausedRoute, publishRoute, recordFix, terminalPairRoute } from "./board-controls.ts";
import type { Board } from "./board-types.types.ts";
import { dismissFinishedRoute, grillTicketRoute, newTicketRequest, writerRetryRoute, writerRunAction } from "./new-ticket-requests.ts";
import { keysOnBoard, queueChildrenRoute, queueRoute } from "./queue-requests.ts";
import { queueActionOf } from "./queue-run-actions.ts";
import { mcpDependenciesOf, moveDependenciesOf } from "./route-dependencies.ts";
import type { BoardRequest, ControlPostCall, QueueActionCall, RequestParts, RouteCall } from "./route-table.types.ts";
import { choiceRoute } from "./saved-choice.ts";

/**
 * Runs one request through the route table: a write is saved once its answer is, and a read is answered as it is.
 *
 * @param board the board the request is for
 * @param store the board's queue store, which a write is saved through
 * @param request the request's method, path, body and query
 * @param request.method the request's method
 * @param request.path the request's path
 * @param request.body the request's parsed body
 * @param request.query the request's query string
 */
export function routeRequest(board: Board, store: SavingStore, { method, path, body, query }: RequestParts): Promise<[number, unknown]> {
  return boardWrites.during({ method, path }, () => {
    const answer = routeApi({ board, method, path, body, query });
    return method === "GET" ? answer : onceSaved(store, answer);
  });
}

const PLUGIN_PATHS: ReadonlySet<string> = new Set(["/api/plugins/action", "/api/plugins/secret"]);

/**
 * The route table: each request is answered by the first group that names its method and path, and a path none names is a 404.
 *
 * @param request the request, with the board the routes act on
 * @param request.board the board the routes act on
 * @param request.method the request's method
 * @param request.path the request's path
 * @param request.body the request's parsed body
 * @param request.query the request's query string
 */
export async function routeApi(request: BoardRequest): Promise<[number, unknown]> {
  const { board, method, path, body, query } = request;
  return (await readRoute(board, { method, path, query })) ?? (await postRoute({ board, method, path, body }))
    ?? (await writerRoute({ board, method, path, body })) ?? (await checkHereRoute(board, { method, path, body })) ?? (await settingsEditRoute({ board, method, path, body }))
    ?? (await pluginActionRoute({ board, method, path, body })) ?? (await queueActionRoute({ board, method, path, body }))
    ?? (await heldRepositoryRoutes(board, { method, path, body })) ?? (await mcpRoutes(mcpDependenciesOf(board), { method, path, body, query }))
    ?? budgetRoute(board.deps.budget, method, path) ?? readinessAnswer(board, { method, path, body })
    ?? storeRoute(board, { method, path, body, query }) ?? [404, { error: `no route ${method} ${path}` }];
}

/**
 * The routes over the files the board keeps beside its queue: its After-merge checks, lessons, session asks and signals.
 *
 * @param board what holds the settings, the queue and the clock
 * @param request the request's method, path, body and query
 */
function storeRoute(board: Board, request: RequestParts): [number, unknown] | Promise<[number, unknown]> | undefined {
  const { settings, store, now } = board;
  const { method, path, body, query } = request;
  const { stateDir } = settings;
  const asks = { stateDir, now, queue: store.get };
  return afterMergeRoute({ stateDir, now }, { method, path, body })
    ?? lessonsRoute({ stateDir, on: settings.lessons === true }, { method, path, body })
    ?? sessionAsksRoute(asks, { method, path, query })
    ?? sessionAnswerRoute(asks, { method, path, body })
    ?? boardSignalsRoute({ stateDir, now }, method, path)
    ?? filingRoutes({ stateDir, now, onBoard: () => keysOnBoard(store.get()), triage: settings.triage }, { method, path, body, query });
}

/**
 * The routes over the held filings, and the opening again of a note triage closed (HEY-675).
 *
 * @param board the board's state, clock, tickets and triage settings
 * @param request the request's method, path, body and query
 */
function filingRoutes(board: FilingsBoard, request: RequestParts): Answer | Promise<Answer> | undefined {
  return filingsWithTriageRoute(board, request) ?? filingsRoute(board, request) ?? reopenRoute(board, request);
}

/**
 * The routes of a held repository: a person's release of its hold (HEY-109), and the move of a ticket to the board that owns its repository (HEY-138, HEY-318).
 *
 * @param board what holds the queue, the clones and the pool
 * @param request the request's method, path and body
 */
async function heldRepositoryRoutes(board: Board, request: MoveRequest): Promise<[number, unknown] | undefined> {
  const released = await repositoryHoldRoute({ store: board.store, clones: board.settings.clones, hostFile: board.deps.hostPath ?? hostFilePath(), origins: () => warmOrigins(board.settings.clones, realOriginRun, board.now), wake: board.wake, view: () => queueView(board) }, request.method, request.path);
  return released ?? moveRoute(moveDependenciesOf(board), request);
}

/**
 * The routes that act on one queued run: amend, remove, retry, approve, respond, answer, start anyway, stop, close, dismiss, type into its pane, and apply or discard its edit; and a decision for its ticket, which needs no run.
 *
 * @param request the request, with the fields named below
 * @param request.board the board the run is on
 * @param request.method the request's method
 * @param request.path the request's path
 * @param request.body the request's parsed body
 */
async function queueActionRoute({ board, method, path, body }: RouteCall): Promise<[number, unknown] | undefined> {
  const action = /^\/api\/queue\/([A-Za-z0-9_-]+)\/(amend|remove|retry|approve|respond|talk|start-anyway|stop|close|dismiss|apply-edit|discard-edit|answer|decision|input)$/.exec(path);
  if (method === "POST" && action) return queueActionAnswer({ board, action, body });
  return undefined;
}

async function queueActionAnswer({ board, action, body }: QueueActionCall): Promise<[number, unknown] | undefined> {
  const [, key, verb] = action;
  const done = await queueActionOf({ board, verb, key, body });
  if (done !== undefined) return done;
  board.wake();
  return [200, queueView(board)];
}

/**
 * The Plugins section's actions (A11-163): install, enable, disable and uninstall a plugin, written as `atomaut plugin` writes them, through the one writer. A refusal is the CLI's sentence and
 * nothing is written. The change takes effect when the board restarts, which the answer says. `/api/plugins/secret` stores a secret typed on the page (A11-445): its answer and its refusals never
 * carry the value, and nothing on this route logs the body. It runs no check of the plugins: the request thread completes a secret's answer with one (`request-thread.ts`).
 *
 * @param request the request, with the fields named below
 * @param request.board the board whose plugins act
 * @param request.method the request's method
 * @param request.path the request's path
 * @param request.body the request's parsed body
 */
async function pluginActionRoute({ board, method, path, body }: RouteCall): Promise<[number, unknown] | undefined> {
  if (method === "POST" && PLUGIN_PATHS.has(path)) return pluginActionAnswer(board, path, body);
  return undefined;
}

async function pluginActionAnswer(board: Board, path: string, body: Json): Promise<[number, unknown]> {
  try {
    return [200, path === "/api/plugins/secret" ? await board.plugins.secret(body) : await board.plugins.act(body)];
  } catch (error) {
    if (!(error instanceof PluginCommandRefusalError) && !(error instanceof SecretRefusalError)) throw error;
    return [400, { error: error.message }];
  }
}

/**
 * The Settings page's edits: a preview, a save and a restore of one file, each checked by the readers (`settings-edit.ts`). They sit beside the other
 * writes, so they are behind the instance's key and its same-origin refusal, and a file is named here by its kind, never by a path a request gives.
 *
 * @param request the request, with the fields named below
 * @param request.board the board whose files are edited
 * @param request.method the request's method
 * @param request.path the request's path
 * @param request.body the request's parsed body
 */
async function settingsEditRoute({ board, method, path, body }: RouteCall): Promise<[number, unknown] | undefined> {
  const edit = /^\/api\/settings\/(preview|save|restore)$/.exec(path);
  if (method !== "POST" || !edit) return undefined;
  const options = { hostPath: board.deps.hostPath ?? hostFilePath(), queuePath: board.deps.queuePath };
  const file = editFileOf(body.file);
  if (edit[1] === "restore") return [200, await restoreBackup(options, file)];
  const changes = changesOf(body.changes);
  if (edit[1] === "preview") return [200, await previewEdit(options, file, changes)];
  const confirmed = Array.isArray(body.confirmed) ? body.confirmed.map(String) : [];
  return [200, await saveEdit(options, file, { changes, answer: { base: String(body.base ?? ""), confirmed } })];
}

/**
 * The file a Settings edit names: the host file or the primary project's declaration, and no other.
 *
 * @param value the `file` the request names
 */
function editFileOf(value: unknown): EditFile {
  if (value === "host.json" || value === "project.json") return value;
  throw new Error("file must be host.json or project.json");
}

/**
 * The changes a Settings edit names: each a key with its value, or with `remove: true`.
 *
 * @param value the `changes` the request gives
 */
function changesOf(value: unknown): Change[] {
  if (!Array.isArray(value)) throw new TypeError("changes must be a list of { key, value } or { key, remove: true }");
  return value.map((change): Change => {
    if (!isObject(change) || typeof change.key !== "string") throw new Error("each change names a key");
    if (change.remove === true) return { key: change.key, remove: true };
    if (change.value === undefined) throw new Error(`${change.key} names no value, and is not removed`);
    return { key: change.key, value: change.value };
  });
}

/**
 * The new-ticket request routes: a request is queued, and a run is stopped or dismissed. The board makes the tickets when a run's drafts are read.
 *
 * @param request the request, with the fields named below
 * @param request.board the board the request is for
 * @param request.method the request's method
 * @param request.path the request's path
 * @param request.body the request's parsed body
 */
async function writerRoute({ board, method, path, body }: RouteCall): Promise<[number, unknown] | undefined> {
  if (method === "POST" && path === "/api/writer") return newTicketRequest(board, body);
  if (method === "POST" && path === "/api/grill-ticket") return grillTicketRoute(board, body);
  if (method === "POST" && path === "/api/writer/dismiss-finished") return dismissFinishedRoute(board, body);
  const writer = /^\/api\/writer\/([A-Za-z0-9_-]+)\/(stop|dismiss|retry)$/.exec(path);
  if (method === "POST" && writer) return writer[2] === "retry" ? writerRetryRoute(board, writer[1], body) : writerRunAction(board, writer[1], writer[2]);
  return undefined;
}

/**
 * The POST routes that queue tickets, save the choice and settings, change the queue's pause and cap, and mint the terminal's pairing code.
 *
 * @param request the request, with the fields named below
 * @param request.board the board the routes act on
 * @param request.method the request's method
 * @param request.path the request's path
 * @param request.body the request's parsed body
 */
async function postRoute({ board, method, path, body }: RouteCall): Promise<[number, unknown] | undefined> {
  if (method !== "POST") return undefined;
  if (path === "/api/terminal-pair") return terminalPairRoute(board);
  if (path === "/api/terminal-run") return [200, await terminalRunFor(board, body)];
  return controlPostRoute({ board, path, body });
}

async function controlPostRoute({ board, path, body }: ControlPostCall): Promise<[number, unknown] | undefined> {
  if (path === "/api/queue") return queueRoute(board, body);
  if (path === "/api/queue-children") return queueChildrenRoute(board, body);
  if (path === "/api/choice") return choiceRoute(board, body);
  if (path === "/api/publish") return publishRoute(board, body);
  if (path === "/api/paused") return pausedRoute(board, body);
  if (path === "/api/interventions") return [200, recordFix(board, body)];
  if (path === "/api/max") return maxRoute(board, body);
  return undefined;
}

