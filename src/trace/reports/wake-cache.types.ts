import type { NOT_DERIVABLE } from "../aggregate/constants.ts";
import type { TraceEvent } from "../store.ts";
import type { wakeCache } from "./wake-cache.ts";

export type WakeTurns = { first: TraceEvent; previous: TraceEvent | null; turns: TraceEvent[] };
export type FirstTurn = { session: string; wakeId: string; at: number; action: string; gap: string; gapMs: number | null; input: number; write: number; read: number; cold: boolean; costUsd: number | null; wakeDollars: number | null };

/** Token counts of one request, by how they were billed. */
export type TokenCounts = { input: number; read: number; write: number; };

/** Options of the money text: whether a figure is a floor. */
export type MoneyOptions = { floor: boolean; };

/** The cold-start figures of a set of first turns. */
export type ColdFigures = { wakes: number; cold: number; rate: number | typeof NOT_DERIVABLE; };

/** A time window, from-inclusive and to-exclusive, in milliseconds. */
export type TimeWindow = { from: number; to: number; };

/** The inputs of the wake-cache report. */
export type WakeCacheOptions = { events: TraceEvent[]; window: TimeWindow; };

/** The inputs of one seat's report. */
export type SeatReportOptions = { seat: string; sessions: string[]; wakes: TraceEvent[]; turns: Map<string, TraceEvent[]>; compactions: Map<string, TraceEvent[]>; window: TimeWindow; };

/** The inputs of one seat's wakes. */
export type SeatWakesOptions = { sessions: string[]; wakes: TraceEvent[]; turns: Map<string, TraceEvent[]>; compactions: Map<string, TraceEvent[]>; };

/** The first turns of one seat's wakes, and how many wakes had no turn. */
export type SeatWakes = { firstTurns: FirstTurn[]; noTurn: number; };

/** The inputs of one action's figures. */
export type ActionFiguresOptions = { action: string; firstTurns: FirstTurn[]; placed: boolean; };

/** The writes priced at each cache lifetime, or not derivable. */
export type WritesByTtl = { fiveMinute: number | typeof NOT_DERIVABLE; oneHour: number | typeof NOT_DERIVABLE; };

/** The inputs of one window action. */
export type WindowActionOptions = { previous: TraceEvent | null; first: TraceEvent; compactions: TraceEvent[]; };

/** The extra footer lines of the rendered report. */
export type RenderExtra = { footer?: string[]; };

/** One action's figures of one seat, as the report returns them. */
export type ActionFigures = ReturnType<typeof wakeCache>["seats"][number]["actions"][number];

/** What `wakeCache` reports: the window, its wakes, each seat's figures and the Codex reviewers' requests. */
export type WakeCacheReport = ReturnType<typeof wakeCache>;

/** One seat's figures, as the report returns them. */
export type SeatFigures = WakeCacheReport["seats"][number];
