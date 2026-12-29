import { pullLabel } from "../../../../src/ticket-mode/board-view/pull-label.ts";
import { pullsOf } from "../../../../src/ticket-mode/board-view/view-types-and-filters.ts";
import { safeHref } from "../../../../src/ticket-mode/queue-view/board-view.ts";
import type { RunEntry } from "../../runs/index.types.ts";
import type { RunBoard } from "../run-detail-model.types.ts";
import type { PullRow, PullStateRow } from "./pull-rows.types.ts";

/** How many characters of a commit the board names: `1f6009d`. */
const SHORT_HEAD = 7;

/**
 * The rows of "Pull requests": each of the run's pull requests, named as the board names it. PURE.
 * @param entry the run whose pull requests are drawn
 */
export const pullRowsOf = (entry: RunEntry): PullRow[] => pullsOf(entry).map(({ url }) => ({ url, href: safeHref(url), label: pullLabel(url), ...pullState(entry, url) }));

/**
 * The state of one pull request: Merged or Closed as the pool last read it, Approved by a reviewer at its head, Draft for a draft the run opened, else Open.
 * @param entry the run that holds the pull request
 * @param url the address of the pull request
 */
function pullState(entry: RunEntry, url: string): PullStateRow {
  const settled = entry.pullStates?.[url];
  if (settled === "merged") return { state: "Merged", tone: "merged", detail: "" };
  if (settled === "closed") return { state: "Closed", tone: "closed", detail: "" };
  const head = entry.pullHeads?.[url];
  if (head?.review === "approved") return { state: "Approved", tone: "approved", detail: `Approved at ${head.head.slice(0, SHORT_HEAD)}` };
  if (entry.outcome?.kind === "draft-pr") return { state: "Draft", tone: "draft", detail: "Draft" };
  return { state: "Open", tone: "open", detail: "" };
}

/** The boards on which a run has not opened its pull requests yet, so the empty panel says the worker will. */
const WORKING_BOARDS: ReadonlySet<RunBoard> = new Set(["running", "queued", "blocked"]);

/**
 * What the empty "Pull requests" panel says.
 * @param board the run's board
 */
export const noPullsText = (board: RunBoard): string => (WORKING_BOARDS.has(board) ? "None yet. The worker opens them when its steps finish." : "This run opened no pull requests.");
