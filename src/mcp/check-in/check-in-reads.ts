// @ts-check
/** What `check_in` reads: every source at once, each given {@link PART_MS}, so one that hangs or fails costs only its own part. */
import { namingUnreadable, withoutNulls } from "../../lib/received.ts";
import type { BudgetView } from "../../ticket-mode/board-routes/budget-route.types.ts";
import type { RunChangesRead } from "../../ticket-mode/board-routes/run-changes-route.types.ts";
import type { HeldPullsRead } from "../../ticket-mode/pull-routes/held-route.types.ts";
import type { UnqueuedRead } from "../../ticket-mode/pull-routes/unqueued-route.types.ts";
import type { NewsRead } from "../../ticket-mode/retro-figures/news.types.ts";
import type { BoardClient } from "../board/board-client.types.ts";
import { readAsks, readBoardSignals, readFilings, readHealth, readHost, readQueue } from "../board/board-reads.ts";
import type { ChecksHereRead } from "../check-here/check-here.types.ts";
import { askErrors } from "../logs/errors-tool.ts";
import { settled, within } from "../read-tools/settled-reads.ts";
import type { CheckInReads, CheckInWindow, Part } from "./check-in-reads.types.ts";

/** The longest one source is waited for. The sources are read at once, so the whole call answers in about this long. */
export const PART_MS = 8000;

const part = <T>(read: Promise<T>): Promise<Part<T>> => settled(within(read, PART_MS));

const readUnqueued = async (board: BoardClient): Promise<UnqueuedRead> => (await board.read("/api/pulls/unqueued")) as UnqueuedRead;

const readHeldPulls = async (board: BoardClient): Promise<HeldPullsRead> => (await board.read("/api/pulls/held")) as HeldPullsRead;

const readBudget = async (board: BoardClient): Promise<BudgetView> => (await board.read("/api/budget")) as BudgetView;

const readRetroNews = async (board: BoardClient): Promise<NewsRead> => (await board.read("/api/retro/news")) as NewsRead;

const readChecksHere = async (board: BoardClient): Promise<ChecksHereRead> => (await board.read("/api/checks-here")) as ChecksHereRead;

/**
 * Every source of `board`, read at once.
 * @param board the board that is read
 * @param window the start of the window, in ms, and whether the caller asked for it
 */
export async function readCheckIn(board: BoardClient, window: CheckInWindow): Promise<CheckInReads> {
  const { since } = window;
  const [queue, asks, health, signals, filings, host, changes, errors, budget, unqueued, retro, checksHere, held] = await Promise.all([
    part(readQueue(board)), part(readAsks(board)), part(readHealth(board)), part(readBoardSignals(board)),
    part(readFilings(board, { triage: true })), part(readHost(board)), part(readChanges(board, window)), part(askErrors(board, { sinceMs: since })), part(readBudget(board)), part(readUnqueued(board)), part(readRetroNews(board)), part(readChecksHere(board)), part(readHeldPulls(board)),
  ]);
  return { queue, asks, health, signals, filings, host, changes, errors, budget, unqueued, retro, checksHere, held };
}

/** The changes of `board` since `since`, in ms; `isAsked` tells the board the caller chose it, so automatic answers already listed since then are listed again. */
async function readChanges(board: BoardClient, { since, isAsked }: CheckInWindow): Promise<RunChangesRead> {
  const read = (await board.read(`/api/run-changes?since=${since}${isAsked ? "&asked=1" : ""}`)) as RunChangesRead;
  return namingUnreadable(withoutNulls(read, ["sendBacks"]), { paperworkHolds: "the record of the reviewers cannot be read", autoAnswers: "the record of automatic answers cannot be read" });
}
