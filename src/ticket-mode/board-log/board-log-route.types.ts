// @ts-check
/** The types of the board's log route: what it reads through, the request it answers, and the ask it reads from the query. */
import type { BoardLogAsk, BoardLogRead } from "./board-log.types.ts";

/** What the route reads through: the board's clock, and the log reader (the real one when absent). */
export type BoardLogRouteDependencies = Readonly<{ now: () => number; boardLog?: (ask: BoardLogAsk) => Promise<BoardLogRead> }>;

/** What the route answers: a status and a body. */
export type RouteAnswer = [number, unknown];

/** The request the route is given: its method, path, body and query. */
export type RouteRequest = { method: string; path: string; body: unknown; query: URLSearchParams };

/** A query that names a valid ask. */
export type LogAsk = Readonly<{ ask: BoardLogAsk }>;

/** A query that names no valid ask, and why. */
export type LogAskRefusal = Readonly<{ error: string }>;
