// @ts-check
/** What `check_in` reads: every source at once, each given {@link PART_MS}, so one that hangs or fails costs only its own part. */
import type { BudgetView } from "../../ticket-mode/board-routes/budget-route.ts";
import type { ErrorsRead } from "../../ticket-mode/failure-alerts/errors.ts";
import type { HostRead } from "../../ticket-mode/board-routes/host-route.ts";
import type { RunChangesRead } from "../../ticket-mode/board-routes/run-changes-route.ts";
import type { UnqueuedRead } from "../../ticket-mode/pull-routes/unqueued-route.ts";
import type { BoardClient } from "../board-client.ts";
import { type AsksRead, type HealthRead, type QueueRead, readAsks, readBoardSignals, readFilings, readHealth, readHost, readQueue } from "../board-reads.ts";
import { askErrors } from "../errors-tool.ts";
import { settled, within } from "../read-tools.ts";

/** The longest one source is waited for. The sources are read at once, so the whole call answers in about this long. */
export const PART_MS = 8_000;

/** One source's answer: its value, or null with why. */
export type Part<T> = Readonly<{ value: T | null; failure: string | null }>;

/** Every source's answer. */
export type CheckInReads = Readonly<{
  queue: Part<QueueRead>; asks: Part<AsksRead>; health: Part<HealthRead>; signals: Part<Awaited<ReturnType<typeof readBoardSignals>>>;
  filings: Part<Awaited<ReturnType<typeof readFilings>>>; host: Part<HostRead>; changes: Part<RunChangesRead>; errors: Part<ErrorsRead>; budget: Part<BudgetView>;
  unqueued: Part<UnqueuedRead>;
}>;

const part = <T>(read: Promise<T>): Promise<Part<T>> => settled(within(read, PART_MS));

/** The changes of `board` since `since`, in ms. */
const readChanges = async (board: BoardClient, since: number): Promise<RunChangesRead> => (await board.read(`/api/run-changes?since=${since}`)) as RunChangesRead;

const readUnqueued = async (board: BoardClient): Promise<UnqueuedRead> => (await board.read("/api/pulls/unqueued")) as UnqueuedRead;

const readBudget = async (board: BoardClient): Promise<BudgetView> => (await board.read("/api/budget")) as BudgetView;

/**
 * Every source of `board`, read at once.
 * @param board the board that is read
 * @param since the start of the window, in ms
 */
export async function readCheckIn(board: BoardClient, since: number): Promise<CheckInReads> {
  const [queue, asks, health, signals, filings, host, changes, errors, budget, unqueued] = await Promise.all([
    part(readQueue(board)), part(readAsks(board)), part(readHealth(board)), part(readBoardSignals(board)),
    part(readFilings(board)), part(readHost(board)), part(readChanges(board, since)), part(askErrors(board, { sinceMs: since })), part(readBudget(board)), part(readUnqueued(board)),
  ]);
  return { queue, asks, health, signals, filings, host, changes, errors, budget, unqueued };
}
