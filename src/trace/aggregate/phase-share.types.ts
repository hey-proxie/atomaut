import type { TraceEvent } from "../store.ts";

/** The clock times of a row's milestones, as HH:MM. */
export type PhaseTimes = { filed: string; claimed: string; opened: string; ready: string; reviewed: string; queued: string; closed: string; };

/** One merged row's timeline: its pull request, its milestones and its turns. */
export type PhasedTimeline = { row: number; pr: number; times: PhaseTimes; turns: TraceEvent[]; };
