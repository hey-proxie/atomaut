import type { runBatch } from "../reads/read-memo-and-exit.ts";
import type { GhRun, LiveSessionsReader } from "../index.types.ts";

/** The inputs of `answerGivenOrders`, by name. */
export type AnswerGivenInput = {
  openRows: any[]; run?: GhRun; nowMs?: number; agents?: LiveSessionsReader; batch?: typeof runBatch | undefined;
};

/** One event of a row's timeline, as `readRowTimeline` projects it. */
export type RowTimelineEvent = { event: string; label?: { name: string; }; actor?: string; id?: number; created_at: string; };
