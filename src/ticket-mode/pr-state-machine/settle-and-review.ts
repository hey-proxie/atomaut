// @ts-check
/**
 * A run's settle by its pull requests (A11-173), and a head's review for readiness (A11-179). PURE: it reads no file, network or clock.
 */
import type { PullFeedback } from "../../plugins/contracts/code-host.ts";
import type { PullHead, ViewEntry } from "../board-view/view-types-and-filters.ts";
import { openPulls } from "../board-view/view-types-and-filters.ts";
import { settledByPulls } from "../board-view/pull-settled.ts";
import type { PullState } from "../ticket-source/source.ts";

/**
 * What a review round's `done` does with its ticket, from {@link settleStep}: `complete` it now, since every pull request of the run merged or closed and one merged; `ask` a person, since every one closed unmerged and nothing was built;
 * or `wait` for the merge of the pull requests still open, or not yet read, and `reason` says which.
 */
export type SettleStep = Readonly<{ do: "complete" }> | Readonly<{ do: "wait" | "ask"; reason: string }>;

/**
 * THE SETTLE OF A RUN BY ITS PULL REQUESTS (A11-173). `entry` is the run, whose own pull requests are judged; `states` is what the tracker read of them, by address. Every one merged or closed, with one merged, completes the ticket; every one closed
 * unmerged asks a person; else the run waits for the ones still open or unread, which the reason names. PURE: it reads no file, network or clock.
 * @param entry the run, whose own pull requests are judged
 * @param states what the tracker read of its pull requests, by address
 */
export function settleStep(entry: ViewEntry, states: Readonly<Record<string, PullState>>): SettleStep {
  const read = { ...entry, pullStates: states };
  const settled = settledByPulls(read);
  if (settled === "completed") return { do: "complete" };
  if (settled === "cancelled") return { do: "ask", reason: "its pull requests were closed without merging" };
  const open = openPulls(read).map(({ url }) => url);
  return { do: "wait", reason: open.length === 0 ? "it has no pull request to settle it" : `${open.join(", ")} not merged or closed yet: the ticket completes when they merge` };
}

/**
 * What a read says of a head's review for readiness (A11-179), or undefined when the code host did not say: `none` when no review sits at the head, whatever GitHub's decision says, `approved` when the newest verdict on the head approves it
 * and GitHub's review decision is approved or needs none, `changes-requested` when a verdict is there and either asks for changes, and `none` otherwise, which is also a branch whose decision still asks for a review. GitHub's decision
 * follows the pull request and not the commit (A11-340): it stays `changes-requested` after a push to a head nobody has reviewed, so it says nothing of a head without a verdict. PURE.
 * @param read the code host's read of the head's review
 * @param read.verdictAtHead the newest verdict at the head, null for none
 * @param read.reviewDecision the code host's review decision for the pull request
 */
export function reviewAtHead(read: Pick<PullFeedback, "verdictAtHead" | "reviewDecision">): PullHead["review"] {
  if (read.verdictAtHead === undefined || read.reviewDecision === undefined) return undefined;
  if (read.verdictAtHead === null) return "none";
  if (read.reviewDecision === "changes-requested" || read.verdictAtHead === "changes-requested") return "changes-requested";
  const approvedAtHead = read.verdictAtHead === "approved" && (read.reviewDecision === "approved" || read.reviewDecision === null);
  return approvedAtHead ? "approved" : "none";
}
