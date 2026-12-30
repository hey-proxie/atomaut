/** Taking a run off the board: when it is refused, and when it may be called done. */
import { pullLabel } from "../../ticket-mode/board-view/pull-label.ts";
import { runStatus } from "../../ticket-mode/board-view/pull-status-and-notes/status-and-holds.ts";
import type { ViewEntry } from "../../ticket-mode/board-view/view-types-and-filters.ts";
import { openPulls } from "../../ticket-mode/board-view/view-types-and-filters.ts";
import type { QueueRead } from "../board/board-reads.types.ts";
import type { ToolAnswer } from "../protocol.types.ts";
import { refused } from "./action-tool.ts";
import type { ActionDependencies } from "./action-tool.types.ts";
import { phaseAfter } from "./run-phase.ts";
import type { TakeOff } from "./taken-off.types.ts";

/** The refusal for taking `entry`'s run off the board while its ticket has an open pull request, which the run is the board's way to answer (`doing` is what was asked, `instead` what to do first); null when it has none. PURE. */
export function openPullRefusal(entry: ViewEntry, doing: string, instead: string): ToolAnswer | null {
  const open = openPulls(entry);
  if (open.length === 0) return null;
  return refused(`refused: ${entry.ticket.key} has an open pull request (${open.map(({ url }) => pullLabel(url)).join(", ")}), and ${doing} the run would leave it with nothing to answer it: ${instead}`);
}

/** What each verb that takes a run off the board says once the board's answer no longer holds the run. */
const TAKEN_OFF: Readonly<Record<TakeOff["verb"], string>> = { remove: "removed", dismiss: "dismissed" };

/** Whether the board's answer shows the run `before` taken off, given the run `left` under its key in that answer (undefined when none): it is gone, or it was queued and is not any more (the finished run a talk session replaced comes back under its key). PURE. */
const isTakenOff = (before: ViewEntry, left: ViewEntry | undefined): boolean => left === undefined || (before.phase === "queued" && left.phase !== "queued");

/**
 * Post `verb` for the run `before`, and say it is done only when the board's answer shows it: the run is gone, or it was queued and is not any more (Remove of a queued talk session puts back the finished run it replaced under the same key). A board that answers 200 over a run it left as it was is refused in its own words, never reported as done (HEY-107).
 *
 * @param dependencies the board
 * @param before the run as the tool read it before posting
 * @param spec what is posted
 * @param spec.verb the route's verb, `remove` or `dismiss`
 * @param spec.body the body it is posted with, empty when left out
 */
export async function takenOff(dependencies: ActionDependencies, before: ViewEntry, { verb, body = {} }: TakeOff): Promise<ToolAnswer> {
  const key = before.ticket.key;
  const answer = await dependencies.board.send(`/api/queue/${encodeURIComponent(key)}/${verb}`, body) as QueueRead | null;
  const entries = Array.isArray(answer?.entries) ? answer.entries : [];
  const left = entries.find((entry) => entry.ticket.key === key);
  if (isTakenOff(before, left)) return { text: `${TAKEN_OFF[verb]} ${key}${phaseAfter(answer, key)}` };
  return refused(`refused: ${key} is still on the board, ${left.phase} (${runStatus(left, entries)}): the board did not ${verb} it`);
}
