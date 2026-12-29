import type { TraceEvent } from "../store.ts";
import type { aggregate } from "./report.ts";

/** The fields of a fixture turn: the ones `turn` reads, and the rest of the store's turn fields. */
export type TurnFields = Omit<Partial<TraceEvent>, "row" | "tokens" | "model" | "cost" | "costUsd"> & { when: string; session: string; cost: number | null; row: number | null; tokens?: number[]; model?: string; };

/** The fields of a fixture wake event. */
export type WakeFields = { id: string; when: string; session: string; causeKey: string; extra?: Partial<TraceEvent>; };

/** The fields of a fixture pull request. */
export type PullFields = { number: number; row: number; openedIso: string; mergedIso: string; };

/** The fields of a fixture pull request in a named repository. */
export type RepositoryPullFields = { repo: string; number: number; row: number; openedIso: string; mergedIso: string; };

/** The fields of a fixture row reading. */
export type ReadingFields = { row: number; measured: boolean; wakes?: number; unmeasured?: string; };

/** One week of a report. */
export type ReportWeek = ReturnType<typeof aggregate>["weeks"][number];

/** The part of a report that `weekOf` reads. */
export type ReportForWeek = Pick<ReturnType<typeof aggregate>, "weeks">;
