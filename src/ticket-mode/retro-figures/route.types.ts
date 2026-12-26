import type { CodeHost } from "../../plugins/contracts/code-host.ts";
import type { NewsItem } from "./news.types.ts";
import type { Clock } from "./host-reads.types.ts";

/** What the retro routes are given: the board's code host, its repositories, its clock and its state directory; `wait` is a timer a test controls. */
export type RetroRouteDependencies = Readonly<{ codeHost: CodeHost; repositories: () => Promise<readonly string[]>; now: () => number; stateDir?: string; wait?: Clock["wait"] }>;

export type RetroRouteRequest = Readonly<{ method: string; path: string; query: URLSearchParams }>;

/** What the routes are given once the board is known to have a state directory. */
export type Served = RetroRouteDependencies & Readonly<{ stateDir: string }>;

/** Why a query names no period. */
export type Refused = Readonly<{ error: string }>;

/** The news of one state directory as last worked out, and when that began. */
export type News = { readonly began: number; items: readonly NewsItem[] };
