import type { Body, Write } from "./index.types.ts";

/** How a route's write is read from the match of its path and the body. */
export type RouteOf = (match: RegExpExecArray, body: Body) => Write | null;

/** A route: the pattern its path must match, and how the match becomes a write. */
export type RouteRule = readonly [RegExp, RouteOf];
