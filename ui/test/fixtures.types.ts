import type { Fetch } from "../src/api/request.types.ts";
import type { ConfigView, FilingsView, People, PickView, ProjectView, QueueView, SuggestionView, Ticket, TicketCheck, TicketsPageView, TicketView, ViewConnection, WritersView } from "../src/api/types.ts";
import type { VIEWER } from "./fixtures/stand-defaults.ts";

/** The fields a fixture ticket takes: its key and project, who has it, its Goal labels, and any other field of a ticket. */
export type TicketFields = Readonly<{ key: string; project?: string; assignee?: typeof VIEWER; goals?: readonly string[] }> & Partial<Omit<TicketView, "key" | "project" | "assignee" | "labels">> & Readonly<{ labels?: readonly Readonly<{ name: string; group: string | null }>[] }>;

/** A failure an instance answers with: the status and its sentence, and, as `ticket:ui`'s proxy sends beside a "cannot reach" sentence, the last answer it kept. */
export type Failure = Readonly<{ status: number; error: string; lastKnown?: Readonly<{ value: unknown; readAt: string }> }>;

/** A request an instance was given: its method, its path with the query, and its JSON body when it had one. */
export type Request = Readonly<{ method: string; path: string; body?: unknown }>;

/** The method of a request, and its JSON body when it has one. */
export type SentRequest = Readonly<{ method: string; body?: unknown }>;

/** The answer a route gives: an HTTP status and a JSON body as text. */
export type RouteAnswer = Readonly<{ status: number; body: string }>;

/** One event of a run's log: its kind, such as `pr-opened`. */
export type LogEvent = Readonly<{ kind: string }>;

/** The queue as an instance holds it, with the log of each run when it has one. */
export type QueueWithRunLog = QueueView & Readonly<{ runLog?: Readonly<Record<string, unknown>> }>;

/** The options of the Tickets board's stand: whether the queue is paused, and whether its tickets are the viewer's. */
export type TicketsBoardOptions = Readonly<{ paused?: boolean; assigned?: boolean }>;

/** How many tickets a filler group makes, and the status, order and first key number they take. */
export type FillerOptions = Readonly<{ count: number; status: string; statusOrder: number; from: number }>;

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
  connections?: readonly ViewConnection[]; refusal?: string; connectionsFail?: boolean; instances?: Readonly<Record<string, InstanceAnswers>>; fallback?: InstanceAnswers;
  /** Leaves every call to an instance unanswered, as one that is slow to answer does, while the connections are read. */
  holdInstance?: boolean;
  /** Leaves only the queue unanswered, as a slow queue read does. */
  holdQueue?: boolean;
}>;

/** A `fetch` that answers from a stand, and the paths and requests it was given. */
export type RecordingFetch = Fetch & Readonly<{ paths: string[]; requests: Request[] }>;

/** The function that answers one request from a stand. */
export type StandAnswerer = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
