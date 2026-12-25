import type { TraceEvent } from "../store.ts";

/** The clock times of a row's milestones, as HH:MM. */
export type PhaseTimes = { filed: string; claimed: string; opened: string; ready: string; reviewed: string; queued: string; closed: string; };

/** One merged row's timeline: its pull request, its milestones and its turns. */
export type PhasedTimeline = { row: number; pr: number; times: PhaseTimes; turns: TraceEvent[]; };

/** A phase, by its name, as the phase shares list it. */
export type NamedPhase = { phase: any; };

/** A phase's share of the wall-clock. */
export type WallShareOf = { wallShare: any; };

/** A phase's share of the dollars. */
export type DollarShareOf = { dollarShare: any; };

/** A dearest row, by its number. */
export type DearestRow = { row: any; };
