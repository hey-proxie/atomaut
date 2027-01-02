import type { BudgetView } from "../../ticket-mode/board-routes/budget-route.types.ts";
import type { HostRead } from "../../ticket-mode/board-routes/host-route.types.ts";
import type { RunChangesRead } from "../../ticket-mode/board-routes/run-changes-route.types.ts";
import type { ErrorsRead } from "../../ticket-mode/failure-alerts/errors.types.ts";
import type { HeldPullsRead } from "../../ticket-mode/pull-routes/held-route.types.ts";
import type { UnqueuedRead } from "../../ticket-mode/pull-routes/unqueued-route.types.ts";
import type { NewsRead } from "../../ticket-mode/retro-figures/news.types.ts";
import type { readBoardSignals, readFilings } from "../board/board-reads.ts";
import type { AsksRead, HealthRead, QueueRead } from "../board/board-reads.types.ts";
import type { ChecksHereRead } from "../check-here/check-here.types.ts";

/** One source's answer: its value, or null with why. */
export type Part<T> = Readonly<{ value: T | null; failure: string | null }>;

/** Every source's answer. */
export type CheckInReads = Readonly<{
  queue: Part<QueueRead>; asks: Part<AsksRead>; health: Part<HealthRead>; signals: Part<Awaited<ReturnType<typeof readBoardSignals>>>;
  filings: Part<Awaited<ReturnType<typeof readFilings>>>; host: Part<HostRead>; changes: Part<RunChangesRead>; errors: Part<ErrorsRead>; budget: Part<BudgetView>;
  unqueued: Part<UnqueuedRead>; retro: Part<NewsRead>; checksHere: Part<ChecksHereRead>; held: Part<HeldPullsRead>;
}>;

/** Where the window of a check-in starts, in ms, and whether the caller asked for that start or took the default. */
export type CheckInWindow = Readonly<{ since: number; isAsked: boolean }>;
