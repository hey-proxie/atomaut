// @ts-check
import type { AfterMergeNaming } from "../../../src/plugins/contracts/after-merge-naming.types.ts";

const AFTER_MERGE_NAMING: AfterMergeNaming = "names how that line will be run and by whom";

/**
 * What the reviewer is told about a Done-when line the ticket puts under "After merge".
 * Every prompt carries it, the first review's, the reprompt's and the re-review's: a rule only in the re-review brief would leave every first review to block on a Done-when line no branch can meet.
 * It agrees with the reviewer's role file, which allows a deferral only where the row itself says so: an "After merge" part is the ticket itself saying so.
 */
export const POST_MERGE_RULE = "A Done-when line under the ticket's \"After merge\" part is not a merge condition: do not block the pull request on it. "
  + `Check instead that the pull request ${AFTER_MERGE_NAMING}. A pull request that names neither has a defect, and that line names it.`;

/**
 * What the reviewer is told about a Done-when line the ticket puts under "Before merge" that no branch can meet before merge (A11-275): it is treated as an After-merge line, said so in the review, and not blocked on.
 * The one finding it allows on such a line is the post-merge rule's own: a pull request that does not say how and by whom the line will be run.
 * The planner moves such a line before any code is written, so this rule is the backstop for a ticket planned before that, a tracker the board could not write, or a line the planner missed.
 */
export const IMPOSSIBLE_BEFORE_MERGE_RULE = "A Done-when line under the ticket's \"Before merge\" part that no branch can meet before merge, because it needs a published release, a person's own machine, or something else the worker cannot reach, "
  + "is treated as an After-merge line. Say so in your review: name the line, say why it cannot be met before merge, and say that you treat it as After merge. Do not block the pull request on it. "
  + "As for any After-merge line, check that the pull request says how that line will be run after merge and by whom. A pull request that says neither has a defect, and that line names it. That is the only finding you raise on such a line.";
