// @ts-check
import type { Server } from "node:http";

import type { TicketSource } from "../plugins/contracts/tracker.types.ts";
import type { Ticket, TrackerProject } from "../plugins/contracts/tracker-records.types.ts";
import type { Json } from "./board-routes/local-http.types.ts";
import type { UpdateNote } from "./board-view/run-view/update-banner.types.ts";
import type { ProblemOptions } from "./plugin-settings/plugins.types.ts";
import type { PluginsApi } from "./plugin-settings/plugins-api.ts";
import type { Pool } from "./pool/pool.ts";
import type { Queue } from "./queue/queue-entries-and-outcomes.ts";
import type { TrackerReads } from "./read-routes/tracker-reads.types.ts";
import type { Readiness } from "./readiness/readiness.ts";
import type { TicketSettings } from "./settings/index.types.ts";
import type { pickEmptyText } from "./ticket-picking/pick-scope.ts";

/** The version this instance runs, the breaking update that drains, if one does (A11-169), and the version an update is moving to while it moves (A11-217). */
export type UpdateView = Readonly<{ version: string | null; note: UpdateNote | null; next: string | null }>;

/** What a read takes from the pool: why runs are held, what is wrong with the host, the pull requests' review lines, the review claims' warning and the reviewer's state. A board with no pool reads none. */
export type ReadPool = Partial<Pick<Pool, "held" | "hostAlerts" | "pullReviews" | "claimWarning" | "reviewerState">>;

/** The files the reads open: the host file (`ATOMAUT_HOST`'s when unset), the queue, the saved choice and the Claude Code plugins' install record (the machine's own when unset). */
export type ReadPaths = Readonly<{ hostPath?: string; queuePath: string; choicePath: string; pluginRecord?: string }>;

/** What the reads act on: the settings, the tracker, the queue as last stored, the pool's readings, the tickets the page last read, and the readers of the board's other parts. */
export type ReadBoard = Readonly<{
  settings: TicketSettings;
  source: TicketSource;
  store: { get: () => Queue };
  pool: ReadPool;
  /** The tickets the page last listed, and the latest claim each in-work one without a run here carries, as the tracker last said (A11-168). */
  known: { tickets: Map<string, Ticket>; claims: Map<string, string> };
  /** This instance's name as a claim names it (`claimantOf`), read once. */
  claimant: () => string;
  plans: boolean;
  paths: ReadPaths;
  update: () => UpdateView;
  terminalAddress: () => Promise<string | null>;
  plugins: Pick<PluginsApi, "read">;
  /** What the Settings page's Claude Code plugins are read through, when not the machine's own programs: the request thread's readers, which spawn nothing. */
  problems?: ProblemOptions;
  /** What `/api/health` answers (A11-282). Absent, the route is not served, as on an instance from before it. */
  health?: () => unknown;
  /** The clock `/api/interventions` names today by: the time now when absent. */
  now?: () => number;
  /** Each listed ticket's readiness score (A11-443), made from this thread's own copies of the page's tickets. Absent, `POST /api/readiness` is not served here. */
  readiness?: Readiness;
}> & TrackerReads;

/** How an answer is made: the route table of the thread that answers, by method, path, body and query. */
export type Api = (method: string, path: string, given: Readonly<{ body: Json; query?: URLSearchParams }>) => Promise<[number, unknown]>;

/** What `answerKeyed` is given: the instance's port, its key and its route table. */
export type AnswerKeyedOptions = Readonly<{ port: number; key: string; api: Api }>;

/** What `answerRoute` is given: the instance's port and its route table. */
export type AnswerRouteOptions = Readonly<{ port: number; api: Api }>;

/** A refused request: its status and the sentence that says why. */
export type DeniedAnswer = Readonly<{ status: number; error: string }>;

/** A route call that carries a body: its method, its path and its parsed body. */
export type BodyRouteCall = Readonly<{ method: string; path: string; body: Json }>;

/** A route call that carries a query: its method, its path and its query string. */
export type QueryRouteCall = Readonly<{ method: string; path: string; query: URLSearchParams }>;

/** What a read group acts on: the board, and the request's method, path and query. */
export type ReadSeams = Readonly<{ board: ReadBoard; method: string; path: string; query: URLSearchParams }>;

/** The mark a ticket carries where another instance holds it. */
export type TakenMark = Readonly<{ taken?: string }>;

/** A ticket as `/api/tickets` answers it: with `taken` where it holds. The UI's client names this type, so a field renamed here fails its `tsc`. */
export type TicketView = Ticket & TakenMark & Readonly<{
  /** Never sent now (A11-257): nothing holds a ticket for an open decision. The page's and the built UI's dead branches still read it, and A11-202, A11-241 and A11-245 hold those files; a follow-up removes both. */
  needsDecision?: Readonly<{ kind: string; reason: string }>;
}>;

/** One page of a scope's tickets as `/api/tickets?assignee=` answers it: each ticket as `/api/tickets` shows it, and the cursor of the next page or null. */
export type TicketsPageView = Readonly<{ tickets: readonly TicketView[]; next: string | null }>;

/** One of the tracker's projects as `/api/projects` answers it (A11-378). */
export type ProjectView = TrackerProject;

/** What `/api/pick` answers: the words an empty Pick list says. */
export type PickView = Readonly<{ empty: ReturnType<typeof pickEmptyText> }>;

/** The port a test's listening server is on. */
export type ListeningPort = { port: number };

/** A server on a free port, and the port it listens on. */
export type Serving = Readonly<{ port: number; server: Server }>;
