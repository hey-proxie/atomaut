/** Types of publishing. */

import type { CreatedDiscussionAnswer, DiscussionCategoriesAnswer, DiscussionEditionsAnswer, MilestoneRecord } from "../answer-shapes.types.ts";
import type { RowsRun } from "../record-shapes.types.ts";

/** The milestones, the Discussions and the draft releases, read and written. */
export interface RowsPublishing {
  /**
   * Every milestone of `repo`, open and closed.
   * @param request the repository to read
   * @param request.repo the repository, as `owner/name`
   * @param request.run the runner the read is made with
   */
  allMilestonesOf(request: { repo: string; run: RowsRun }): MilestoneRecord[];
  /**
   * The repository's id and its Discussion categories (id and slug of each): the response's `data`.
   * @param request the repository to read
   * @param request.owner the repository's owner
   * @param request.name the repository's name
   * @param request.run the runner the read is made with
   */
  discussionCategoriesOf(request: { owner: string; name: string; run: RowsRun }): DiscussionCategoriesAnswer;
  /**
   * The newest hundred Discussions of a category (id, title, url of each): the response's `data`.
   * @param request the category to read
   * @param request.owner the repository's owner
   * @param request.name the repository's name
   * @param request.categoryId the category's id
   * @param request.run the runner the read is made with
   */
  discussionEditionsOf(request: { owner: string; name: string; categoryId: string; run: RowsRun }): DiscussionEditionsAnswer;
  /**
   * Creates a Discussion: the response's `data` (`createDiscussion.discussion.url`).
   * @param request the Discussion to create
   * @param request.repositoryId the repository's id
   * @param request.categoryId the category's id
   * @param request.title the Discussion's title
   * @param request.body the Discussion's body
   * @param request.run the runner the call is made with
   */
  createDiscussion(request: { repositoryId: string; categoryId: string; title: string; body: string; run: RowsRun }): CreatedDiscussionAnswer;
  /**
   * Replaces the body of a Discussion: the response's `data`.
   * @param request the Discussion to update
   * @param request.discussionId the Discussion's id
   * @param request.body the Discussion's new body
   * @param request.run the runner the call is made with
   */
  updateDiscussion(request: { discussionId: string; body: string; run: RowsRun }): unknown;
  /**
   * Whether `tag` has a release and whether it is a draft; `null` when there is none or it cannot be read.
   * @param request the tag to read
   * @param request.repo the repository, as `owner/name`
   * @param request.tag the tag's name
   * @param request.run the runner the read is made with
   */
  draftReleaseOf(request: { repo: string; tag: string; run: RowsRun }): { isDraft: boolean } | null;
  /**
   * Creates a DRAFT release for `tag` with `file` attached.
   * @param request the release to create
   * @param request.repo the repository, as `owner/name`
   * @param request.tag the tag's name
   * @param request.file the file to attach
   * @param request.title the release's title
   * @param request.notes the release's notes
   * @param request.run the runner the call is made with
   */
  createDraftRelease(request: { repo: string; tag: string; file: string; title: string; notes: string; run: RowsRun }): void;
  /**
   * Uploads `file` to the release of `tag`, replacing an asset of the same name.
   * @param request the asset to upload
   * @param request.repo the repository, as `owner/name`
   * @param request.tag the tag's name
   * @param request.file the file to upload
   * @param request.run the runner the call is made with
   */
  uploadReleaseAsset(request: { repo: string; tag: string; file: string; run: RowsRun }): void;
}
