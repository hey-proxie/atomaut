/**
 * Only the fields the shell reads are filled, so the fixtures are cast to the server's types: a field the shell starts to read that is missing here fails its check.
 */
import type { Fetch } from "../src/api/request.types.ts";
import type { CiWeeksView, ConfigView, ConnectionsView, FilingsView, PickView, ProjectView, QueueView, People, SuggestionView, Ticket, TicketCheck, TicketsPageView, TicketView, ViewConnection, WritersView } from "../src/api/types.ts";

export const HERE: ViewConnection = { name: "here", kind: "local" };
export const PERSONAL: ViewConnection = { name: "personal", kind: "ssh" };
export const WORK: ViewConnection = { name: "work", kind: "https" };

export const VIEWER = { id: "u-me", name: "Me" };
export const OTHER = { id: "u-other", name: "Someone" };

/** A stand-in for the tab the page opens in a click, showing `href`. */
export const standInTab = (href = "") => ({ closed: false, close: rstest.fn(), location: { href } });

type TicketFields = Readonly<{ key: string; project?: string | null; assignee?: typeof VIEWER | null; goals?: readonly string[] }> & Partial<Omit<TicketView, "key" | "project" | "labels">> & Readonly<{ labels?: readonly Readonly<{ name: string; group: string | null }>[] }>;

/**
 * `/api/config`: who the key is, and the Assignee scope the list starts on.
 * @param fields the config fields that replace the defaults
 */
export const config = (fields: Partial<ConfigView> = {}): ConfigView => ({ viewer: VIEWER, pickDefault: "you", ...fields }) as ConfigView;

/**
 * `/api/config` as an instance that queues, plans and writes answers it: the models and efforts the queue options offer, and the defaults they start from.
 * @param fields the config fields that replace the defaults
 */
export const queueingConfig = (fields: Partial<ConfigView> = {}): ConfigView => config({
  models: ["sonnet", "opus"], efforts: ["low", "medium", "high"], choice: { model: "sonnet", effort: "high", planModel: "opus", planEffort: "low", writerModel: "", writerEffort: "" },
  planner: true, plan: "plan", pick: "assigned to you", pickOpen: "open", scopes: false, writer: true, writerGrill: true, terminal: null, ...fields,
} as Partial<ConfigView>);

/**
 * `/api/queue` holding one run in each of the phases.
 * @param phases the phase of each run, in order
 */
export const queueOf = (...phases: readonly string[]): QueueView => ({ entries: phases.map((phase, index) => ({ ticket: { key: `A11-${index + 1}` }, phase })) }) as unknown as QueueView;

/** A failure an instance answers with: the status and its sentence, and, as `ticket:ui`'s proxy sends beside a "cannot reach" sentence, the last answer it kept. */
export type Failure = Readonly<{ status: number; error: string; lastKnown?: Readonly<{ value: unknown; readAt: string }> }>;

/** A request an instance was given: its method, its path with the query, and its JSON body when it had one. */
export type Request = Readonly<{ method: string; path: string; body?: unknown }>;

/**
 * What one instance answers. The reads are the first six; `post` answers a request that changes something (the queue, a Grill) with a body or a failure, and answers 404 where it names none,
 * so a check that does not mean to post fails if the page does. `pages` are the pages of a scope read on demand, by scope, in order.
 */
export type InstanceAnswers = Readonly<{
  config?: ConfigView; tickets?: readonly TicketView[]; queue?: QueueView; queueFails?: Failure; ticketsFail?: Failure; configFail?: Failure;
  parents?: readonly Ticket[]; people?: People; pagesFail?: Failure; pick?: PickView; writer?: WritersView; pages?: Readonly<Record<string, readonly TicketsPageView[]>>;
  /** The tracker's projects (A11-378); a project's pages are `pages` under `project:<name>`. */
  projects?: readonly ProjectView[];
  /** What the whole-workspace search answers for the words asked (A11-378), or the failure it answers with (A11-387). */
  search?: (text: string) => readonly TicketView[] | Failure;
  post?: (path: string, body: unknown) => unknown | Failure;
  /** The After-merge checks of each ticket, as its own read (`GET /api/queue/<key>`) sends them (A11-302). */
  ticketChecks?: Readonly<Record<string, readonly TicketCheck[]>>;
  /** The sentence an instance sends instead of any ticket's checks when it cannot read them (A11-302). */
  ticketChecksUnreadable?: string;
  /** What `/api/suggestion` answers for the keys asked (A11-435), or the failure it answers with; absent, the route is not there, as on an instance from before it. */
  suggestion?: (keys: readonly string[]) => SuggestionView | Failure;
  /** What `/api/filings` answers (HEY-160), or the failure it answers with; absent, the route is not there, as on an instance from before it. */
  filings?: FilingsView | Failure;
  /** What `/api/health` answers; absent, the route is not there. */
  health?: unknown;
}>;

/**
 * Used by the component checks (as the client's `fetch`) and by the page checks (answered through Playwright's `page.route`), so both see the same instance.
 */
export type Stand = Readonly<{
  connections?: readonly ViewConnection[]; refusal?: string | null; connectionsFail?: boolean; instances?: Readonly<Record<string, InstanceAnswers>>; fallback?: InstanceAnswers;
  /** Leaves every call to an instance unanswered, as one that is slow to answer does, while the connections are read. */
  holdInstance?: boolean;
  /** Leaves only the queue unanswered, as a slow queue read does. */
  holdQueue?: boolean;
}>;

const json = (body: unknown, status = 200): { status: number; body: string } => ({ status, body: JSON.stringify(body) });

/**
 * A failure as the proxy answers it: its sentence, and its `lastKnown` when it has one.
 * @param failure the failure the instance answers with
 * @param failure.status the HTTP status the answer carries
 * @param failure.error the sentence the answer carries
 * @param failure.lastKnown the last answer the instance kept, when it has one
 */
const failed = ({ status, error, lastKnown }: Failure): { status: number; body: string } => json({ error, ...(lastKnown === undefined ? {} : { lastKnown }) }, status);

const isFailure = (value: unknown): value is Failure => typeof value === "object" && value !== null && "status" in value && "error" in value;

/** What the instance leaves out of a run in the queue it lists, and sends in the run's own read (`queue-view.ts`, A11-270). */
const DETAIL_ONLY = ["plannedSteps", "currentStep", "feedback", "session"] as const;

/**
 * What the search answers: its matches, or the tracker's refusal.
 * @param found the matches the search found, or the tracker's refusal
 */
const searchAnswer = (found: readonly TicketView[] | Failure): { status: number; body: string } => (isFailure(found) ? failed(found) : json(found));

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
const suggestionAnswer = (answer: SuggestionView | Failure): { status: number; body: string } => (isFailure(answer) ? failed(answer) : json(answer));

/**
 * The body of a request as JSON, or undefined when it has none.
 * @param init the request's init, whose body is JSON text when it has one
 */
const bodyOf = (init: RequestInit | undefined): unknown => (typeof init?.body === "string" ? JSON.parse(init.body) : undefined);

/**
 * A `fetch` that answers from the stand, and records the path of every request it was given and, in `requests`, each with its method and body.
 * @param stand the stand-in instance to answer from
 */
export function standFetch(stand: Stand): Fetch & Readonly<{ paths: string[]; requests: Request[] }> {
  const paths: string[] = [];
  const requests: Request[] = [];
  return Object.assign(serveFrom(stand, paths, requests) as Fetch, { paths, requests });
}

function serveFrom(stand: Stand, paths: string[], requests: Request[]): (input: RequestInfo | URL, init?: RequestInit) => Promise<Response> {
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const path = String(input);
    const request = { method: init?.method ?? "GET", body: bodyOf(init) };
    paths.push(path);
    requests.push({ ...request, path });
    if (isHeld(stand, path, request.method)) return new Promise<Response>(() => undefined);
    return responseFor(answerFor(stand, path, request), path);
  };
}

function isHeld(stand: Stand, path: string, method: string): boolean {
  return (stand.holdInstance === true && path !== "/api/connections") || (stand.holdQueue === true && path.endsWith("/api/queue") && method === "GET");
}

function responseFor(answer: { status: number; body: string } | null, path: string): Response {
  return answer === null ? Response.json({ error: `no route ${path}` }, { status: 404 }) : new Response(answer.body, { status: answer.status, headers: { "Content-Type": "application/json" } });
}

/**
 * The answer to one request (a path `/api/...` or `/c/<name>/api/...`, and its method and body), as a status and a JSON body, or null for a path no instance has.
 * @param stand the stand-in instance to answer from
 * @param path the path of the request, with its query
 * @param request the method of the request, and its JSON body when it has one
 */
export function answerFor(stand: Stand, path: string, request: Readonly<{ method: string; body?: unknown }> = { method: "GET" }): { status: number; body: string } | null {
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
function healthAnswer(answers: InstanceAnswers, route: string | undefined): { status: number; body: string } | null {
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
function mainReadAnswer(answers: InstanceAnswers, route: string | undefined, path: string): { status: number; body: string } | null {
  switch (route) {
    case "/api/config":
      return answers.configFail === undefined ? json(answers.config ?? config()) : failed(answers.configFail);
    case "/api/tickets":
      return answers.ticketsFail === undefined ? (pageAnswer(answers, new URLSearchParams(path.split("?")[1] ?? "")) ?? json(answers.tickets ?? [])) : failed(answers.ticketsFail);
    case "/api/queue":
      return answers.queueFails === undefined ? json(listOf(answers.queue ?? queueOf())) : failed(answers.queueFails);
    default: return null;
  }
}

/**
 * The answer to the plain reads: the parents, the CI weeks and the people.
 * @param answers the instance's answers
 * @param route the route the path holds, when it has one
 * @returns the answer, or null for a route this does not answer
 */
function plainReadAnswer(answers: InstanceAnswers, route: string | undefined): { status: number; body: string } | null {
  switch (route) {
    case "/api/parents":
      return json(answers.parents ?? []);
    case "/api/ci-weeks":
      return json(CI_WEEKS);
    case "/api/people":
      return answers.people === undefined ? null : json(answers.people);
    default: return null;
  }
}

/**
 * The answer to the scope reads: the projects, the search and the pick.
 * @param answers the instance's answers
 * @param route the route the path holds, when it has one
 * @param path the whole path, for the query
 * @returns the answer, or null for a route this does not answer
 */
function scopeReadAnswer(answers: InstanceAnswers, route: string | undefined, path: string): { status: number; body: string } | null {
  switch (route) {
    case "/api/projects":
      return answers.projects === undefined ? null : json(answers.projects);
    case "/api/search":
      return answers.search === undefined ? null : searchAnswer(answers.search(new URLSearchParams(path.split("?")[1] ?? "").get("q") ?? ""));
    case "/api/pick":
      return answers.pick === undefined ? null : json(answers.pick);
    default: return null;
  }
}

/**
 * The answer to the on-demand reads: the writer, the filings and the suggestion.
 * @param answers the instance's answers
 * @param route the route the path holds, when it has one
 * @param path the whole path, for the query
 * @returns the answer, or null for a route this does not answer
 */
function lateReadAnswer(answers: InstanceAnswers, route: string | undefined, path: string): { status: number; body: string } | null {
  switch (route) {
    case "/api/writer":
      return answers.writer === undefined ? null : json(answers.writer);
    case "/api/filings":
      return answers.filings === undefined ? null : isFailure(answers.filings) ? failed(answers.filings) : json(answers.filings);
    case "/api/suggestion":
      return answers.suggestion === undefined ? null : suggestionAnswer(answers.suggestion((new URLSearchParams(path.split("?")[1] ?? "").get("keys") ?? "").split(",")));
    default: return null;
  }
}

/**
 * The answer to a run's own read, `/api/queue/<key>`, or null for any other route.
 * @param answers the instance's answers
 * @param route the route the path holds, when it has one
 * @returns the run's answer, or null
 */
function runRouteAnswer(answers: InstanceAnswers, route: string | undefined): { status: number; body: string } | null {
  const run = route === undefined ? null : /^\/api\/queue\/([^/]+)$/.exec(route);
  return run === null ? null : runAnswer(answers, decodeURIComponent(run[1]));
}

function connectionsAnswer(stand: Stand): { status: number; body: string } {
  if (stand.connectionsFail) return json({ error: "no" }, 500);
  const view: ConnectionsView = { connections: [...(stand.connections ?? [HERE])], refusal: stand.refusal ?? null };
  return json(view);
}

/**
 * `/api/queue` as the instance lists it: each run without what only its own page draws, and of the logs only the events that opened a pull request, which the Runs page reads.
 * @param queue the queue as the instance holds it
 */
function listOf(queue: QueueView): QueueView {
  const { runLog, ...rest } = queue as QueueView & { runLog?: unknown };
  const entries = queue.entries.map((entry) => Object.fromEntries(Object.entries(entry).filter(([field]) => !(DETAIL_ONLY as readonly string[]).includes(field))));
  const logs = Object.entries((runLog ?? {}) as Readonly<Record<string, readonly { kind: string }[]>>).flatMap(([key, events]) => (events.some(({ kind }) => kind === "pr-opened") ? [[key, events.filter(({ kind }) => kind === "pr-opened")]] : []));
  return { ...rest, entries, ...(logs.length === 0 ? {} : { openedPullLog: Object.fromEntries(logs) }) } as unknown as QueueView;
}

/**
 * `/api/queue/<key>`: the run in full with its log, as the queue holds them, or a 404 for a run it does not hold.
 * @param answers the instance's answers
 * @param key the ticket key of the run asked for
 */
function runAnswer(answers: InstanceAnswers, key: string): { status: number; body: string } {
  if (answers.queueFails !== undefined) return failed(answers.queueFails);
  const queue = (answers.queue ?? queueOf()) as QueueView & { runLog?: Readonly<Record<string, unknown>> };
  const entry = queue.entries.find((candidate) => candidate.ticket.key === key);
  return entry === undefined ? json({ error: `no run ${key} on the queue` }, 404) : json({ entry, runLog: queue.runLog?.[key] ?? [], ...(answers.ticketChecks?.[key] === undefined ? {} : { afterMergeChecks: answers.ticketChecks[key] }), ...(answers.ticketChecksUnreadable === undefined ? {} : { afterMergeUnreadable: answers.ticketChecksUnreadable }) });
}

/**
 * The answer to a request that changes something, or to a read the instance has no answer for.
 * @param answers the instance's answers
 * @param route the route the request was sent to
 * @param request the method of the request, and its JSON body when it has one
 */
function postAnswer(answers: InstanceAnswers, route: string, request: Readonly<{ method: string; body?: unknown }>): { status: number; body: string } | null {
  if (request.method !== "POST" || answers.post === undefined) return null;
  const answer = answers.post(route, request.body);
  return isFailure(answer) ? json({ error: answer.error }, answer.status) : json(answer);
}

/**
 * The pages of the scope an `/api/tickets?assignee=` names, or of the project a `?project=` names (under `project:<name>`), from the cursor `after` names.
 * @param answers the instance's answers
 * @param query the query of the tickets read, with its scope and cursor
 */
function pageAnswer(answers: InstanceAnswers, query: URLSearchParams): { status: number; body: string } | null {
  const project = query.get("project");
  const listed = project === null ? query.get("assignee") : `project:${project}`;
  if (listed !== null && answers.pagesFail !== undefined) return json({ error: answers.pagesFail.error }, answers.pagesFail.status);
  const pages = answers.pages?.[listed ?? ""];
  if (pages === undefined) return null;
  const index = Number(query.get("after") ?? 0);
  return json({ ...pages[index], next: index + 1 < pages.length ? String(index + 1) : null });
}

/**
 * An instance sized as the boards draw theirs: 37 tickets assigned to you in a11ign (15, 9, 6, 3, 2 and 1 by goal, and one with none), 8, 1 and 1 in three other projects, and three
 * runs running. The sidebar a page check captures then has the numbers of the boards' sidebar, so the two can be set side by side.
 * @param connection the connection the stand's one instance is named by
 */
export function boardSizedStand(connection: ViewConnection = PERSONAL): Stand {
  const goals: readonly (readonly [string, number])[] = [["Clean boundaries", 15], ["Fleet", 9], ["Old org gate (review)", 6], ["v3: outside adopter", 3], ["Capture quality", 2], ["NVDA emulator", 1]];
  const tickets: TicketView[] = [];
  const next = () => `A11-${tickets.length + 1}`;
  for (const [goal, count] of goals) for (let made = 0; made < count; made += 1) tickets.push(ticket({ key: next(), goals: [goal] }));
  tickets.push(ticket({ key: next() }));
  for (const [project, count] of [["agent-org", 8], ["announcement-emulator", 1], ["auth-capture-check", 1]] as const) for (let made = 0; made < count; made += 1) tickets.push(ticket({ key: next(), project }));
  return { connections: [connection], instances: { [connection.name]: { config: config(), tickets, queue: queueOf("running", "running", "running", "queued") } } };
}

/**
 * A ticket of the Pick list: its project, who has it, and its Goal labels. Any other field of a ticket can be given, and a `labels` list adds to the goals.
 * @param fields the ticket's fields, as the Pick list draws them
 * @param fields.key the ticket's key
 * @param fields.project the project the ticket is in, a11ign by default
 * @param fields.assignee who has the ticket, the viewer by default
 * @param fields.goals the names of the Goal labels it has
 * @param fields.labels the labels it has beyond its Goal labels
 * @param fields.rest any other field of the ticket
 */
export function ticket({ key, project = "a11ign", assignee = VIEWER, goals = [], labels: others = [], ...rest }: TicketFields): TicketView {
  const labels = [...goals.map((name) => ({ name, group: "Goal" })), ...others];
  return { key, title: `Title of ${key}`, description: "", url: "", branch: "", status: "Backlog", statusOrder: 1, team: "A11", project, priority: 0, parent: null, labels, assignee, ...rest } as TicketView;
}

/** The rows the Tickets board draws, by key, title and goal: the first of the 25 in its Backlog section. `A11-24` has ten open sub-issues, `A11-180` is on the queue and `A11-53` has an open decision. */
const BOARD_ROWS: readonly (readonly [string, string, string | null])[] = [
  ["A11-24", "agent-org stands alone: a11ign runs product checks only, and the org acts on it from outside", "Clean boundaries"],
  ["A11-180", "lab's cross-repo leg runs old-org tests against agent-org's internals and goes red on every atomaut release", null],
  ["A11-65", "INCIDENT 2026-10-06: the agents host hung for 2 h 15 min unnoticed and fleet auto-off refused for ~12 h unread; the record, the corrected measurements and the class-fix rows (chairman, via ceo)", "Fleet"],
  ["A11-63", "The screen loop's observation names an unnamed alert from the text beneath it, as the CLI's screenOf already does (from #5564)", "Capture quality"],
  ["A11-62", "auth-capture-check is a declared code repository, so a row whose Region is in it opens without an Outside-Region line (from #5703)", "Old org gate (review)"],
  ["A11-54", "ceo's ruling: trunk.yml's trunkBuildTest stays unscoped for now: it is not duplicate work, the merge queue's own check is scoped too", "Old org gate (review)"],
  ["A11-53", "An authenticated run on a private repository, written down and verified cold: a fresh session performs it from the document alone, twice", "v3: outside adopter"],
  ["A11-50", "Label all fifteen worker boxes with their UniFi names", "Fleet"],
  ["A11-32", "Run the outsider test for real and record it (a11ign#4425 done-when 6)", "Clean boundaries"],
  ["A11-30", "Renovate opens no PROJECT_REF bump on agent-org: read why and fix it, so agent-org#1267 can proceed", "Clean boundaries"],
  ["A11-29", "Verify The weekly token-cost unit misses a CI-health comment that lands after its last Monday start (follow-up to a11ign#5290)", "Old org gate (review)"],
  ["A11-27", "Re-lay the control plane's two timer units from /root/control and give the patch window A11Y_PVE_KEY (live half of a11ign#5506)", "Fleet"],
];

const TEN_SUB_ISSUES = Array.from({ length: 10 }, (_, index) => `A11-9${index}`);

/**
 * The instance the Tickets boards draw: 37 tickets assigned to you in a11ign (25 in Backlog, the rows of the board first, and 12 in Todo), 8, 1 and 1 in three other projects, three runs
 * running and one finished, and `queue` as given. A11-180 is on the queue. `assigned` is false for the instance of the empty board, whose tickets are all someone else's. The goal counts the first twelve leave of the board's (15, 9, 6, 3, 2 and 1) are spread over the rest of the 37.
 * @param options the flags the instance is drawn with
 * @param options.paused whether the queue is paused
 * @param options.assigned whether the tickets are the viewer's
 */
export function ticketsBoardStand({ paused = false, assigned = true }: Readonly<{ paused?: boolean; assigned?: boolean }> = {}): Stand {
  const owner = assigned ? VIEWER : OTHER;
  const first = boardRowTickets(owner);
  const goals = [...Array.from({ length: 12 }, () => "Clean boundaries"), ...Array.from({ length: 6 }, () => "Fleet"), ...Array.from({ length: 3 }, () => "Old org gate (review)"), ...Array.from({ length: 2 }, () => "v3: outside adopter"), "Capture quality", "NVDA emulator"];
  const filler = ({ count, status, statusOrder, from }: Readonly<{ count: number; status: string; statusOrder: number; from: number }>) => Array.from({ length: count }, (_, index) => ticket({ key: `A11-${from + index}`, title: `Another ticket, ${from + index}`, status, statusOrder, assignee: owner, goals: [goals[(from === 100 ? 0 : 13) + index]] }));
  const others = (project: string, count: number, from: number) => Array.from({ length: count }, (_, index) => ticket({ key: `A11-${from + index}`, title: `A ticket of ${project}`, project, assignee: owner }));
  const tickets = [...first, ...filler({ count: 13, status: "Backlog", statusOrder: 1, from: 100 }), ...filler({ count: 12, status: "Todo", statusOrder: 2, from: 200 }), ...others("agent-org", 8, 300), ...others("announcement-emulator", 1, 400), ...others("auth-capture-check", 1, 410)];
  const queue = { entries: [{ ticket: { key: "A11-180" }, phase: "finished" }, ...queueOf("running", "running", "running").entries], paused } as unknown as QueueView;
  return { connections: [PERSONAL], instances: { personal: { config: queueingConfig(), tickets, queue } } };
}

function boardRowTickets(owner: TicketFields["assignee"]) {
  return BOARD_ROWS.map(([key, title, goal]) => ticket({
    key, title, goals: goal === null ? [] : [goal], assignee: owner, url: `https://linear.app/a11ign/issue/${key}`,
    ...(key === "A11-24" ? { children: TEN_SUB_ISSUES } : {}),
    ...(key === "A11-53" ? { needsDecision: { kind: "open", reason: "Two readings of the ticket" } } : {}),
  } as never));
}
