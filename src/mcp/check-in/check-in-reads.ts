// @ts-check
/** What `check_in` reads: every source at once, each given {@link PART_MS}, so one that hangs or fails costs only its own part. */
import type { UnqueuedRead } from "../../ticket-mode/pull-routes/unqueued-route.types.ts";
import { readAsks, readBoardSignals, readFilings, readHealth, readHost, readQueue } from "../board/board-reads.ts";
import { askErrors } from "../logs/errors-tool.ts";
import { settled, within } from "../read-tools.ts";
import type { BoardClient } from "../board/board-client.types.ts";
import type { Part, CheckInReads } from "./check-in-reads.types.ts";
import type { BudgetView } from "../../ticket-mode/board-routes/budget-route.types.ts";
import type { NewsRead } from "../../ticket-mode/retro-figures/news.types.ts";
import type { RunChangesRead } from "../../ticket-mode/board-routes/run-changes-route.types.ts";

/** The longest one source is waited for. The sources are read at once, so the whole call answers in about this long. */
export const PART_MS = 8_000;

const part = <T>(read: Promise<T>): Promise<Part<T>> => settled(within(read, PART_MS));

/** The changes of `board` since `since`, in ms. */
const readChanges = async (board: BoardClient, since: number): Promise<RunChangesRead> => (await board.read(`/api/run-changes?since=${since}`)) as RunChangesRead;

const readUnqueued = async (board: BoardClient): Promise<UnqueuedRead> => (await board.read("/api/pulls/unqueued")) as UnqueuedRead;

const readBudget = async (board: BoardClient): Promise<BudgetView> => (await board.read("/api/budget")) as BudgetView;

const readRetroNews = async (board: BoardClient): Promise<NewsRead> => (await board.read("/api/retro/news")) as NewsRead;

/**
 * Every source of `board`, read at once.
 * @param board the board that is read
 * @param since the start of the window, in ms
 */
export async function readCheckIn(board: BoardClient, since: number): Promise<CheckInReads> {
  const [queue, asks, health, signals, filings, host, changes, errors, budget, unqueued, retro] = await Promise.all([
    part(readQueue(board)), part(readAsks(board)), part(readHealth(board)), part(readBoardSignals(board)),
    part(readFilings(board)), part(readHost(board)), part(readChanges(board, since)), part(askErrors(board, { sinceMs: since })), part(readBudget(board)), part(readUnqueued(board)), part(readRetroNews(board)),
  ]);
  return { queue, asks, health, signals, filings, host, changes, errors, budget, unqueued, retro };
}
