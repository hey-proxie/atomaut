import type { Json } from "../board-routes/local-http.types.ts";
import type { Board } from "./board-types.types.ts";

/** The method, path, parsed body and query string of one request. */
export type RequestParts = Readonly<{ method: string; path: string; body: Json; query: URLSearchParams }>;

/** One request with the board its routes act on. */
export type BoardRequest = Readonly<{ board: Board; method: string; path: string; body: Json; query: URLSearchParams }>;

/** The board, method, path and parsed body that a route group needs. */
export type RouteCall = Readonly<{ board: Board; method: string; path: string; body: Json }>;

/** The board and the matched queue action, with the request's body. */
export type QueueActionCall = Readonly<{ board: Board; action: RegExpExecArray; body: Json }>;

/** The board and the matched path, with the request's body. */
export type ControlPostCall = Readonly<{ board: Board; path: string; body: Json }>;
