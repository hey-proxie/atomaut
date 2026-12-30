// @ts-check
import type { ReviewBrief } from "../../../src/plugins/contracts/reviewer.types.ts";

/**
 * What a first review is told, as the `brief` says, when its head's checks wait only for this review (A11-549, HEY-391): the gate's own line says the checks have settled green, which is not true of this head. They wait for the reviewer's verdict or for a hold on merging (HEY-468). Nothing for any other head. PURE.
 * @param brief the brief, which says whether the head's checks wait only for this review
 */
export function approvalOnlyRedWords(brief: Pick<ReviewBrief, "approvalOnlyRed"> | undefined): string {
  if (brief?.approvalOnlyRed !== true) return "";
  return " Correction to that line: this head's checks have not settled green. `deliberateRefusals`, and the `gate` that needs it, are red, cancelled or still waiting only for your review or for a hold that keeps the pull request from merging; neither is a reason to wait or to block, and every other check that holds a review has passed. Review the head as you would any other.";
}

/**
 * What the reviewer is told of the checks that failed on the head and are not required (A11-175): they held nothing, so the review started, and a failure this diff caused is still a defect to name.
 * Nothing when there are none.
 * @param names the names of the checks that failed at this head
 */
export function unrequiredRedWords(names: readonly string[] | undefined): string {
  if (names === undefined || names.length === 0) return "";
  return `These checks failed at this head and are not required, so they did not hold this review: ${names.map((name) => `\`${name}\``).join(", ")}. A failure this diff caused is still a defect to name.`;
}
