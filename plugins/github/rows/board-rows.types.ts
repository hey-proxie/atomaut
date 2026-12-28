import type { RowsRun } from "../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";

/** The arguments of issuePageOf. */
export type IssuePageArguments = { repo: string; after: string | null; run: RowsRun };

/** The arguments of allMilestonesOf. */
export type AllMilestonesArguments = { repo: string; run: RowsRun };

/** The arguments of discussionCategoriesOf. */
export type DiscussionCategoriesArguments = { owner: string; name: string; run: RowsRun };

/** The arguments of discussionEditionsOf. */
export type DiscussionEditionsArguments = { owner: string; name: string; categoryId: string; run: RowsRun };

/** The arguments of createDiscussion. */
export type CreateDiscussionArguments = { repositoryId: string; categoryId: string; title: string; body: string; run: RowsRun };

/** The arguments of updateDiscussion. */
export type UpdateDiscussionArguments = { discussionId: string; body: string; run: RowsRun };

/** The arguments of draftReleaseOf. */
export type DraftReleaseArguments = { repo: string; tag: string; run: RowsRun };

/** The arguments of createDraftRelease. */
export type CreateDraftReleaseArguments = { repo: string; tag: string; file: string; title: string; notes: string; run: RowsRun };

/** The arguments of uploadReleaseAsset. */
export type UploadReleaseAssetArguments = { repo: string; tag: string; file: string; run: RowsRun };

/** The arguments of rowsListedIn. */
export type RowsListedInArguments = { repo: string; state: "open" | "closed"; limit: number; fields: string; run: RowsRun };

/** The arguments of pullsListedIn. */
export type PullsListedInArguments = { repo: string; state: "open" | "merged"; limit: number; fields: string; run: RowsRun };

/** The arguments of windowRowsTextOf. */
export type WindowRowsTextArguments = { repo: string; since: string; run: RowsRun };

/** The arguments of editionCommentCountOf. */
export type EditionCommentCountArguments = { repo: string; issue: string; since: string; title: string; run: RowsRun };

/** The arguments of commentBodiesOfIssue. */
export type CommentBodiesOfIssueArguments = { repo: string; number: string | number; run: RowsRun };

/** The arguments of workflowRunListOf. */
export type WorkflowRunListArguments = { repo: string; workflow: string; fields: string; limit: number; run: RowsRun };

/** The arguments of workflowCreatedAtOf. */
export type WorkflowCreatedAtArguments = { repo: string; workflow: string; run: RowsRun };

/** The arguments of boardItemsPageOf. */
export type BoardItemsPageArguments = { owner: string; number: number; cursor: string | null; run: RowsRun };

/** The arguments of touchedItemTextOf. */
export type TouchedItemTextArguments = { owner: string; repo: string; project: number; issue: number; run: RowsRun };

/** The arguments of roadmapFactsOf. */
export type RoadmapFactsArguments = { repo: string; numbers: readonly number[]; run: RowsRun };

/** The arguments of commentAuthorOf. */
export type CommentAuthorArguments = { repo: string; id: string; run: RowsRun };

/** The arguments of headedCommentIdsText. */
export type HeadedCommentIdsTextArguments = { repo: string; row: string; since: string; heading: string; run: RowsRun };

/** The arguments of orgCommentsSinceOf. */
export type OrgCommentsSinceArguments = { repo: string; since: string; loginPrefix: string; run: RowsRun };

/** The arguments of issuesSinceOf. */
export type IssuesSinceArguments = { repo: string; since: string; run: RowsRun };

/** The arguments of labeledEventsOfRow. */
export type LabeledEventsOfRowArguments = { repo: string; number: number; run: RowsRun };

/** The draft state of a release, as `gh release view` prints it. */
export type ReleaseDraftState = { isDraft: boolean };

/** The body of one comment of an issue, as `gh issue view` prints it. */
export type IssueCommentBody = { body: string };

/** A test's answer to a `gh` call: the text it prints, from the argument list it is asked by. */
export type ArgumentsAnswer = (arguments_: string[]) => string;
