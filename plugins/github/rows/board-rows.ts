/** Each read takes the `run` its caller hands it, the board's own, behind its leak guard and buffer. */

import { createDiscussion, discussionCategoriesOf, discussionEditionsOf, updateDiscussion } from "./board-rows/discussions.ts";
import { commentAuthorOf, commentBodiesOfIssue, editionCommentCountOf, headedCommentIdsText, labeledEventsOfRow, orgCommentsSinceOf } from "./board-rows/issue-comments-and-events.ts";
import { allMilestonesOf, issuePageOf, issuesSinceOf, pullsListedIn, rowsListedIn, windowRowsTextOf } from "./board-rows/issue-listings.ts";
import { boardItemsPageOf, touchedItemTextOf } from "./board-rows/project-items.ts";
import { createDraftRelease, draftReleaseOf, uploadReleaseAsset } from "./board-rows/releases.ts";
import { roadmapFactsOf } from "./board-rows/roadmap-facts.ts";
import { workflowCreatedAtOf, workflowRunListOf } from "./board-rows/workflow-runs.ts";

/** The operations of this group. */
export const boardRows = {
  issuePageOf, allMilestonesOf, discussionCategoriesOf, discussionEditionsOf, createDiscussion, updateDiscussion, draftReleaseOf, createDraftRelease, uploadReleaseAsset, rowsListedIn, pullsListedIn, windowRowsTextOf,
  editionCommentCountOf, commentBodiesOfIssue, workflowRunListOf, workflowCreatedAtOf, boardItemsPageOf, touchedItemTextOf, roadmapFactsOf, commentAuthorOf, headedCommentIdsText, orgCommentsSinceOf, issuesSinceOf, labeledEventsOfRow,
};
