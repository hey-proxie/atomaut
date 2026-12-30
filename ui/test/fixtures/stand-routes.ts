/** How a stand-in instance answers each route, as a status and a JSON body. */

import type { CiWeeksView, ConnectionsView, QueueView, SuggestionView, TicketView } from "../../src/api/types.ts";
import type { Failure, InstanceAnswers, LogEvent, QueueWithRunLog, RouteAnswer, SentRequest, Stand } from "../fixtures.types.ts";
import { config, HERE, queueOf } from "./stand-defaults.ts";

const GET_REQUEST: SentRequest = { method: "GET" };

const json = (body: unknown, status = 200): RouteAnswer => ({ status, body: JSON.stringify(body) });

/**
 * A failure as the proxy answers it: its sentence, and its `lastKnown` when it has one.
 * @param failure the failure the instance answers with
 * @param failure.status the HTTP status the answer carries
 * @param failure.error the sentence the answer carries
 * @param failure.lastKnown the last answer the instance kept, when it has one
 */
const failed = ({ status, error, lastKnown }: Failure): RouteAnswer => json({ error, ...(lastKnown !== undefined && { lastKnown }) }, status);

/**
 * The query string of a path, as parameters.
 * @param path the path with its query string
 */
const queryOf = (path: string): URLSearchParams => new URLSearchParams(path.split("?", 2)[1] ?? "");

/**
 * The value of one query parameter of a path, or an empty text.
 * @param path the path with its query string
 * @param name the parameter to read
 */
const parameterOf = (path: string, name: string): string => queryOf(path).get(name) ?? "";

const isFailure = (value: unknown): value is Failure => typeof value === "object" && value !== null && "status" in value && "error" in value;

/** What the instance leaves out of a run in the queue it lists, and sends in the run's own read (`queue-view.ts`, A11-270). */
const DETAIL_ONLY = ["plannedSteps", "currentStep", "feedback", "session"] as const;

/**
 * What the search answers: its matches, or the tracker's refusal.
 * @param found the matches the search found, or the tracker's refusal
 */
const searchAnswer = (found: readonly TicketView[] | Failure): RouteAnswer => (isFailure(found) ? failed(found) : json(found));

/** What `/api/ci-weeks` answers on every stand-in instance (HEY-26): two whole weeks, so the pool bar shows its totals as a board that has kept its ledger does. */
const CI_WEEKS: CiWeeksView = {
  last: { from: "2026-10-12", weighted: 3200, pushes: 41, jobs: 512 },
  before: { from: "2026-10-05", weighted: 4000, pushes: 52, jobs: 640 },
  current: { from: "2026-10-19", weighted: 150, pushes: 3, jobs: 24 },
};

/**
 * What the suggestion route answers: the suggestion, or its refusal.
 * @param answer the suggestion, or its refusal
 */
const suggestionAnswer = (answer: SuggestionView | Failure): RouteAnswer => (isFailure(answer) ? failed(answer) : json(answer));

/**
 * The answer to one request (a path `/api/...` or `/c/<name>/api/...`, and its method and body), as a status and a JSON body, or null for a path no instance has.
 * @param stand the stand-in instance to answer from
 * @param path the path of the request, with its query
 * @param request the method of the request, and its JSON body when it has one
 */
export function answerFor(stand: Stand, path: string, request: SentRequest = GET_REQUEST): RouteAnswer | null {
  if (path === "/api/connections") return connectionsAnswer(stand);
  const [, name, route] = /^\/c\/([^/]+)(\/api\/[^?]+)/.exec(path) ?? [undefined, undefined, /^(\/api\/[^?]+)/.exec(path)?.[1]];
  const answers = answersOf(stand, name);
  const posted = route === undefined ? null : postAnswer(answers, route, request);
  if (posted !== null) return posted;
  return mainReadAnswer(answers, route, path) ?? plainReadAnswer(answers, route) ?? scopeReadAnswer(answers, route, path) ?? lateReadAnswer(answers, route, path) ?? healthAnswer(answers, route) ?? runRouteAnswer(answers, route);
}

/**
 * The answer to the health read, when the instance has the route.
 * @param answers the instance's answers
 * @param route the route the path holds, when it has one
 * @returns the answer, or null
 */
function healthAnswer(answers: InstanceAnswers, route: string | undefined): RouteAnswer | null {
  return route === "/api/health" && answers.health !== undefined ? json(answers.health) : null;
}

/**
 * The answers of the instance the path names: the named connection's, the stand's fallback, or none at all.
 * @param stand the stand-in instance
 * @param name the connection the path names, when it names one
 * @returns the answers to read the routes from
 */
function answersOf(stand: Stand, name: string | undefined): InstanceAnswers {
  if (name !== undefined) return stand.instances?.[decodeURIComponent(name)] ?? stand.fallback ?? {};
  return stand.fallback ?? {};
}

/**
 * The answer to the main reads: the config, the tickets and the queue, each with its failure.
 * @param answers the instance's answers
 * @param route the route the path holds, when it has one
 * @param path the whole path, for the query
 * @returns the answer, or null for a route this does not answer
 */
function mainReadAnswer(answers: InstanceAnswers, route: string | undefined, path: string): RouteAnswer | null {
  switch (route) {
    case "/api/config": { return answers.configFail === undefined ? json(answers.config ?? config()) : failed(answers.configFail); }
    case "/api/tickets": {
      if (answers.ticketsFail !== undefined) return failed(answers.ticketsFail);
      return pageAnswer(answers, queryOf(path)) ?? json(answers.tickets ?? []);
    }
    case "/api/queue": { return answers.queueFails === undefined ? json(listOf(answers.queue ?? queueOf())) : failed(answers.queueFails); }
    default: { return null; }
  }
}

/**
 * The answer to the plain reads: the parents, the CI weeks and the people.
 * @param answers the instance's answers
 * @param route the route the path holds, when it has one
 * @returns the answer, or null for a route this does not answer
 */
function plainReadAnswer(answers: InstanceAnswers, route: string | undefined): RouteAnswer | null {
  switch (route) {
    case "/api/parents": {
      return json(answers.parents ?? []); }
    case "/api/ci-weeks": { return json(CI_WEEKS); }
    case "/api/people": { return answers.people === undefined ? null : json(answers.people); }
    default: { return null; }
  }
}

/**
 * The answer to the scope reads: the projects, the search and the pick.
 * @param answers the instance's answers
 * @param route the route the path holds, when it has one
 * @param path the whole path, for the query
 * @returns the answer, or null for a route this does not answer
 */
function scopeReadAnswer(answers: InstanceAnswers, route: string | undefined, path: string): RouteAnswer | null {
  switch (route) {
    case "/api/projects": {
      return answers.projects === undefined ? null : json(answers.projects); }
    case "/api/search": { return answers.search === undefined ? null : searchAnswer(answers.search(parameterOf(path, "q"))); }
    case "/api/pick": { return answers.pick === undefined ? null : json(answers.pick); }
    default: { return null; }
  }
}

/**
 * The answer to the on-demand reads: the writer, the filings and the suggestion.
 * @param answers the instance's answers
 * @param route the route the path holds, when it has one
 * @param path the whole path, for the query
 * @returns the answer, or null for a route this does not answer
 */
function lateReadAnswer(answers: InstanceAnswers, route: string | undefined, path: string): RouteAnswer | null {
  switch (route) {
    case "/api/writer": {
      return answers.writer === undefined ? null : json(answers.writer); }
    case "/api/filings": { return answers.filings === undefined ? null : (isFailure(answers.filings) ? failed(answers.filings) : json(answers.filings)); }
    case "/api/suggestion": { return answers.suggestion === undefined ? null : suggestionAnswer(answers.suggestion(parameterOf(path, "keys").split(","))); }
    default: { return null; }
  }
}

/**
 * The answer to a run's own read, `/api/queue/<key>`, or null for any other route.
 * @param answers the instance's answers
 * @param route the route the path holds, when it has one
 * @returns the run's answer, or null
 */
function runRouteAnswer(answers: InstanceAnswers, route: string | undefined): RouteAnswer | null {
  const run = route === undefined ? null : /^\/api\/queue\/([^/]+)$/.exec(route);
  return run === null ? null : runAnswer(answers, decodeURIComponent(run[1]));
}

function connectionsAnswer(stand: Stand): RouteAnswer {
  if (stand.connectionsFail) return json({ error: "no" }, 500);
  const view: ConnectionsView = { connections: [...(stand.connections ?? [HERE])], refusal: stand.refusal ?? null };
  return json(view);
}

/**
 * `/api/queue` as the instance lists it: each run without what only its own page draws, and of the logs only the events that opened a pull request, which the Runs page reads.
 * @param queue the queue as the instance holds it
 */
function listOf(queue: QueueView): QueueView {
  const { runLog = {}, ...rest } = queue as QueueWithRunLog;
  const entries = queue.entries.map((entry) => Object.fromEntries(Object.entries(entry).filter(([field]) => !(DETAIL_ONLY as readonly string[]).includes(field))));
  const logs = Object.entries(runLog as Readonly<Record<string, readonly LogEvent[]>>).flatMap(([key, events]) => (events.some(({ kind }) => kind === "pr-opened") ? [[key, events.filter(({ kind }) => kind === "pr-opened")]] : []));
  return { ...rest, entries, ...(logs.length > 0 && { openedPullLog: Object.fromEntries(logs) }) } as unknown as QueueView;
}

/**
 * `/api/queue/<key>`: the run in full with its log, as the queue holds them, or a 404 for a run it does not hold.
 * @param answers the instance's answers
 * @param key the ticket key of the run asked for
 */
function runAnswer(answers: InstanceAnswers, key: string): RouteAnswer {
  if (answers.queueFails !== undefined) return failed(answers.queueFails);
  const queue = (answers.queue ?? queueOf()) as QueueWithRunLog;
  const entry = queue.entries.find((candidate) => candidate.ticket.key === key);
  return entry === undefined ? json({ error: `no run ${key} on the queue` }, 404) : json({ entry, runLog: queue.runLog?.[key] ?? [], ...(answers.ticketChecks?.[key] !== undefined && { afterMergeChecks: answers.ticketChecks[key] }), ...(answers.ticketChecksUnreadable !== undefined && { afterMergeUnreadable: answers.ticketChecksUnreadable }) });
}

/**
 * The answer to a request that changes something, or to a read the instance has no answer for.
 * @param answers the instance's answers
 * @param route the route the request was sent to
 * @param request the method of the request, and its JSON body when it has one
 */
function postAnswer(answers: InstanceAnswers, route: string, request: SentRequest): RouteAnswer | null {
  if (request.method !== "POST" || answers.post === undefined) return null;
  const answer = answers.post(route, request.body);
  return isFailure(answer) ? json({ error: answer.error }, answer.status) : json(answer);
}

/**
 * The pages of the scope an `/api/tickets?assignee=` names, or of the project a `?project=` names (under `project:<name>`), from the cursor `after` names.
 * @param answers the instance's answers
 * @param query the query of the tickets read, with its scope and cursor
 */
function pageAnswer(answers: InstanceAnswers, query: URLSearchParams): RouteAnswer | null {
  const project = query.get("project");
  const listed = project === null ? query.get("assignee") : `project:${project}`;
  if (listed !== null && answers.pagesFail !== undefined) return json({ error: answers.pagesFail.error }, answers.pagesFail.status);
  const pages = answers.pages?.[listed ?? ""];
  if (pages === undefined) return null;
  const index = Number(query.get("after") ?? 0);
  return json({ ...pages[index], next: index + 1 < pages.length ? String(index + 1) : null });
}
