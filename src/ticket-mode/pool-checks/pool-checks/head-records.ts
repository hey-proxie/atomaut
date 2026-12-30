// @ts-check
/** The record the board keeps for a pull request's head across watches: what stays, and what is carried onto the next answer. */
import type { PullFeedback } from "../../../plugins/contracts/code-host.ts";
import type { CheckHead } from "../../board-view/view-types-and-filters.ts";
import { withoutHold } from "../../overrun/overrun-step.ts";

/**
 * A hold with why the board cannot update it from main after its fix merged (A11-428) added to its card's note, when there is a why. PURE.
 * @param answer the record the card's note is added to
 * @param why why the board cannot update the pull request, or undefined when it can
 */
export const withWhy = (answer: CheckHead, why: string | undefined): CheckHead => (why === undefined ? answer : { ...answer, note: `${answer.note}; ${why}` });

/**
 * The checks a rerun found red again, carried onto the record of the next answer for the pull request (A11-343), so a later head's round still knows them; and the reruns made at the head, onto a later record of the same head (HEY-583).
 * @param answer the record of the answer for the pull request, or null when there is none
 * @param known the record the board held for the pull request before this pass
 */
export const withCarried = (answer: CheckHead | null, known: CheckHead | undefined): CheckHead | null => {
  if (answer === null || known === undefined) return answer;
  const redAgain = answer.redAgain ?? known.redAgain;
  const reruns = answer.reruns ?? (known.head === answer.head ? known.reruns : undefined);
  return { ...answer, ...(redAgain !== undefined && { redAgain }), ...(reruns !== undefined && { reruns }) };
};

/**
 * Whether the record of a pull request's checks is kept as it is: there is one, it is not one of checks red elsewhere (made again from each watch's reads, A11-179) unless it says that the head has had its one rerun (HEY-278), and the head has not moved. The record of an update
 * from main (A11-215) is also kept once the head has moved, while the new head's checks have not all concluded, so the card goes on saying why they run. PURE.
 * @param known the record the board holds for the pull request, if any
 * @param read what the board read of the pull request
 */
export const isKept = (known: CheckHead | undefined, read: PullFeedback): known is CheckHead =>
  known !== undefined && (known.step !== "not-ours" || (read.head !== null && known.rerun !== undefined)) && (read.head === null || known.head === read.head || (known.step === "updated" && (read.pendingRequired ?? []).length > 0));

/**
 * A record the board keeps for a head it has answered. A name for a person, and a hold ({@link withoutHold}), is dropped once nothing fails on that head any more: it was fixed, and the head stays answered. What says that the head has had its one rerun is kept (HEY-278). PURE.
 * @param known the record the board holds for the pull request
 * @param read what the board read of the pull request
 */
export function keptRecord(known: CheckHead, read: PullFeedback): CheckHead {
  if (read.failing.length > 0) return known;
  if (known.step === "not-ours") return withoutHold(known);
  if (known.step !== "named") return known;
  const { head, step, rerun, redAgain, answeredTo, reruns } = known;
  return { head, step, ...(rerun?.overrun !== undefined && { rerun }), ...(redAgain !== undefined && { redAgain }), ...(answeredTo !== undefined && { answeredTo }), ...(reruns !== undefined && { reruns }) };
}
