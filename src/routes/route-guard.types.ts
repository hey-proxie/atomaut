import type { Delivery } from "../decision-confidence-post.types.ts";
import type { MessagingOn } from "../messaging/config.types.ts";
import type { renderRouteGuardPost } from "./route-guard-program/reading-text.ts";
import type { Route } from "./route-guard-program/route-starts.ts";

/** A route that is not Sonnet/high: the lower tiers whose first-pass merge the guard compares. */
export type LowerTier = Exclude<Route, "sonnet/high">;

/** The trailing window a reading is taken over: the instant it ends, and its length in milliseconds. */
export type Window = { now: number; windowMs: number };

/** One routing the log holds: the row, when, and what its outcome line says (`via` as written, `route` as written). `tracker` is the key of another tracker's row, absent for the first tracker's. */
export type RouteStart = { row: number; tracker?: string; at: number; route: string; via: string };

/** The starts the log holds by route and by how they were decided, over one window. */
export type RouteShares = {
  since: number; until: number;
  /** Route lines read in the window: `providerStarts` plus every `apart` count, so nothing read is left out of the sum. */
  starts: number; rows: number;
  /** Of `starts`, the route lines of another tracker's rows (counted in every figure here; a subset, not a part of the sum). */
  otherTracker: number;
  providerStarts: number; provider: Readonly<Record<Route, number>>;
  /** The share of provider starts each route took, or `null` when the provider decided none (a share of nothing is not zero). */
  shares: Readonly<Record<Route, number>> | null;
  /** Starts the provider did not decide, by how they were decided; `unrecognised` is a `via` or a provider route this reading has no name for. */
  apart: Readonly<Record<"fallback" | "refused" | "override" | "unrecognised", number>>;
};

/** What the caller read of a routed row once it closed: `merged` with its `CHANGES_REQUESTED` count, or not merged. `unresolved` is a closing pull request whose repository could not be read
 * (agent-org#689): not a row that did not merge, so it is counted apart and never in the merged or unmerged. */
export type RowResult = { merged: boolean; rejections: number; unresolved?: boolean };

/** One lower tier's first-pass reading: how many rows it routed, merged and passed first time, and what became of the rest. */
export type TierReading = {
  route: Route; routed: number; merged: number; firstPass: number;
  /** Routed rows of another tracker: not read, so in none of the counts here. */ otherTracker: number;
  /** Closed with no merged pull request. */ closedUnmerged: number;
  /** Closed, its pull request's repository unreadable: not an outcome. */ unresolved: number;
  /** Not closed, so not yet an outcome. */ open: number;
  readable: boolean;
};

/** The guard's verdict on one lower tier: its gap under Sonnet/high in points, or why it cannot be read. */
export type GuardVerdict =
  | { route: LowerTier; state: "ok" | "breach"; gapPoints: number }
  | { route: LowerTier; state: "not-readable"; why: string };

/** A route start that the provider decided, on a route this reading knows. */
export type RoutedStart = RouteStart & { route: Route };

/** The starts the provider decided by route, and the others by how they were decided. */
export type StartCounts = { provider: Record<Route, number>; apart: RouteShares["apart"] };

/** The reading the post and the readings print: the shares, the tiers, the verdicts and the floor. */
export type RouteGuardReading = Parameters<typeof renderRouteGuardPost>[0];

/** The inputs of reading one window of the log. */
export type ReadingInput = { logPath: string; window: Window };

/** The inputs of the exit code of a run. */
export type ExitInput = { providerDeclared: boolean; logPath: string; reading: RouteGuardReading; verdicts: GuardVerdict[]; unread: string | undefined; now: number };

/** The rows' results, or why they could not be read. */
export type ResultsOrUnread = { results: Map<number, RowResult> | undefined; unread: string | undefined };

/** The inputs of filing the day's incidents. */
export type RecordFailuresInput = { logPath: string; verdicts: GuardVerdict[]; now: number };

/** The inputs of the day's announcement. */
export type PostOfDayInput = { reading: RouteGuardReading; now: number };

/** The inputs of the messenger delivery of the post. */
export type MessengerDeliveryInput = { config: MessagingOn; now: number; defaultLedgerPath: (home: string, environment: Readonly<Record<string, string | undefined>>) => string };

/** Whether the host declares a provider, and where its decision log is. */
export type HostFacts = { providerDeclared: boolean; logPath: () => Promise<string> };

/** The inputs of the post. */
export type PostRouteGuardInput = { text: string; providerDeclared: boolean; delivery: Delivery; now: number };

/** The inputs of a post through the messenger. */
export type PostThroughMessengerInput = { delivery: Extract<Delivery, { via: "messenger" }>; key: string; text: string; now: number };

/** The inputs of a post to the tracker. */
export type PostToTrackerInput = { delivery: Extract<Delivery, { via: "tracker" }>; text: string; day: string };

/** The inputs of the reading's text. */
export type FormatRouteGuardInput = { shares: RouteShares; tiers: Record<Route, TierReading>; verdicts: readonly GuardVerdict[]; minRows: number; unread?: string };

/** The gap of a tier under the baseline: its points, and whether it is over the line. */
export type GapOf = { points: number; over: boolean };

/** The fields of a decision-log line that a route start reads. */
export type LogLineFields = { use?: unknown; id?: unknown; outcome?: unknown; at?: unknown };

/** The options of one outcome line in a test: the provider or fallback that decided it, and when it was written. */
export type OutcomeOptions = { via: string; at?: number };

/** The options of a run of rows of one route in a test: how many rows, and how many merge at once. */
export type TierRowsOptions = { rowCount: number; firstPass: number };

/** A comment the fake epic already carries. */
export type EpicComment = { body: string; createdAt: string };

/** The tracker delivery of the post, as the fake code host gives it. */
export type TrackerDelivery = Extract<Delivery, { via: "tracker" }>;
