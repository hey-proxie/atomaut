import type { Queue } from "../queue/queue-entries-and-outcomes.ts";

/** A run that waits on something only the session can do (A11-275): its ticket and the ticket's address, the run's pull requests, the ask in the worker's words (the exact command, where it runs and what a pass looks like), when the worker declared it, and the route the result is posted to (`POST`, with `{ ask, result }`). */
export type WaitingRunAsk = Readonly<{
  kind: "waiting-run";
  key: string;
  url: string;
  pullRequests: readonly string[];
  ask: string;
  sentAt: number;
  answer: string;
}>;

/** One thing the board asks the session to do: a run that waits on something only the session can do. */
export type SessionAsk = WaitingRunAsk;

/** What `GET /api/session-asks` answers: the board's clock as it listed them, which a session's next read passes as `since`, and the asks, oldest first. */
export type SessionAsksView = Readonly<{ at: number; asks: readonly SessionAsk[] }>;

/** What the route needs of the board: where its state is, and its clock. */
export type SessionAsksBoard = Readonly<{ stateDir: string; now: () => number; queue: () => Queue }>;

/** The method, path and query string of a request to the asks route. */
export type SessionAsksRequest = Readonly<{ method: string; path: string; query: URLSearchParams }>;
