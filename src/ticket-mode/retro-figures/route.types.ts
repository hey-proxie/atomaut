import type { CodeHost } from "../../plugins/contracts/code-host.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { ScorecardReads } from "./figures.types.ts";
import type { Clock } from "./host-reads.types.ts";
import type { WorkedOut } from "./news.types.ts";

/** What the retro routes are given: the board's code host, its repositories, its clock and its state directory; `wait` is a timer a test controls. */
export type RetroRouteDependencies = Readonly<{
  codeHost: CodeHost; repositories: () => Promise<readonly string[]>; now: () => number; stateDir?: string; wait?: Clock["wait"];
  /** What the scorecard reads (HEY-636): the board's queue, and the host file `tickets.prices` is in. With no queue its figures of success read unknown. */
  queue?: () => Queue; settings?: Readonly<{ hostPath: string }>;
}>;

export type RetroRouteRequest = Readonly<{ method: string; path: string; query: URLSearchParams }>;

/** Reads what the scorecard needs, when an answer is to carry one. */
export type ScorecardAsk = () => ScorecardReads;

/** What the routes are given once the board is known to have a state directory. */
export type Served = RetroRouteDependencies & Readonly<{ stateDir: string }>;

/** Why a query names no period. */
export type Refused = Readonly<{ error: string }>;

/** The news of one state directory as last worked out, and when that began. */
export type News = { readonly began: number; worked: WorkedOut | null };
