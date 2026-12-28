/** The reads and writes of the claim's rules read nothing of core's: each takes the `run` its caller hands it. */
import { changedPathsOfPull, closingPullsOf, crossReferencingPullsOf } from "./rules-delivery.ts";
import { blockedByOf, bodyAndLabelsOf, commitsOfPull, hasRowLabel, openPullReviewsOf, openPullsWithFilesOf, pullFilePathsOf, rowShapeFactsOf } from "./rules-reads.ts";
import { addLabelToRowIn, compareShaWithMain, ensureLabelIn } from "./rules-writes.ts";

export const rulesRows = {
  blockedByOf, bodyAndLabelsOf, rowShapeFactsOf, hasRowLabel, openPullReviewsOf, commitsOfPull, closingPullsOf, crossReferencingPullsOf, changedPathsOfPull, openPullsWithFilesOf, pullFilePathsOf,
  ensureLabelIn, addLabelToRowIn, compareShaWithMain,
};
