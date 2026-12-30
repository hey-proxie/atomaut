/** Reviews and comments on a pull request as GitHub answers them, and a ticket whose Done-when the reviewer is quoted. */

import { REVIEWER_LOGIN } from "../../../reviewer-port/reviewer-port.ts";
import { at } from "../run-setup-fixture.test.support.ts";
import { sweptPr } from "../run-setup-fixture/pull-urls.test.support.ts";
import type { ReviewTime } from "./review-records.test.support.types.ts";

/**
 * A review by `login` on `commit`, `ms` after the epoch, as GitHub answers it: the verdict a reviewer posts is one of these.
 * @param login the account that posts the review
 * @param state the review's state, such as `APPROVED`
 * @param commit the head commit the review is on
 */
export const reviewOn = (login: string, state: string, commit: string) => ({ state, submittedAt: at(200), author: { login }, commit: { oid: commit } });

/** The Done-when a ticket writes in two parts: the reviewer is quoted both. */
export const TWO_PART_TICKET = [
  "Fix the migration.", "", "## Acceptance", "", "- it migrates", "", "## Done-when", "", "### Before merge", "", "- the migration test passes", "",
  "### After merge (who runs it)", "", "- the live host runs it. The chairman, after 0.9.0 is installed, with `atomaut migrate` and a `migrated` line.", "", "## Notes", "", "- not part of it",
].join("\n");

/**
 * A review of `commit` by `login`, `minute` minutes into the hour: the reviewer's block and approval, and the order between them.
 * @param login the account that posts the review
 * @param state the review's state, such as `CHANGES_REQUESTED` or `APPROVED`
 * @param given the head commit and the minute the review is posted at
 * @param given.commit the head commit the review is on
 * @param given.minute the minute into the hour the review is posted at
 */
export const reviewAt = (login: string, state: string, given: ReviewTime) => {
  const { commit, minute } = given;
  return { state, submittedAt: at(minute * 60_000), author: { login }, commit: { oid: commit } };
};
/**
 * A conversation comment by `login`, `minute` minutes into the hour: a reply when it follows the block.
 * @param login the account that posts the comment
 * @param minute the minute into the hour the comment is posted at
 * @param body the text of the comment
 */
export const replyAt = (login: string, minute: number, body = "This is not a defect in this diff: the live migration is run after the release.") =>
  ({ author: { login }, createdAt: at(minute * 60_000), body, url: `${sweptPr}#issuecomment-${minute}` });
export const BLOCK = (minute = 10) => reviewAt(REVIEWER_LOGIN, "CHANGES_REQUESTED", { commit: "h1", minute: minute });

/** The approval a reviewer other than the workers' account left on commit `oid`. */
export const approvalAt = (oid: string) => ({ state: "APPROVED", submittedAt: at(5), author: { login: "a11ign-reviewer" }, commit: { oid } });

export const FIRST_HEAD = `1a2b3c4d${"0".repeat(32)}`;
