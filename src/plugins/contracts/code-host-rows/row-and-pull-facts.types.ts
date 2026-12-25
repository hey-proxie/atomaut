import type { BlockerRead, ClosingPullRead, CommandRun, CrossReferencingPull, MilestoneRead, OpenPullFiles, OpenPullReview, PullCommit, RestCommentsRead, RestRowRead, RoadmapFieldRead, RoadmapItemRead, RowShapeFacts } from "../code-host-rows-facts.types.ts";
import type { RowsRun } from "./record-shapes.types.ts";

/**
 * The facts the row modules read off a row and its pull requests: the REST reads of a row, its milestones, roadmap, blockers and shape, and the pull requests that close or touch it.
 */

export interface RowsRowFacts {
  /**
   * The arguments that create the label `label` in `repo`, or update it (`--force`): the claim runs them one at a time or hands them to its executor to wait together.
   * @param label the label to create or update
   * @param repository the repository the label is in
   */
  ensureLabelArgs(label: string, repository: string): string[];
  /**
   * A row as REST states it. THROWS when `gh` fails; `{ unreadable }` for an answer that is not a row.
   * @param request the row to read
   * @param request.repo the repository, as `owner/name`
   * @param request.number the row's number
   * @param request.run the runner the read is made with
   */
  readRestRow(request: { repo: string; number: number; run: RowsRun }): RestRowRead;
  /**
   * A row's last 100 comments (bodies, oldest first) as REST states them. THROWS when `gh` fails; `{ unreadable }` for an answer that is not a list of pages.
   * @param request the row to read
   * @param request.repo the repository, as `owner/name`
   * @param request.number the row's number
   * @param request.run the runner the read is made with
   */
  readRestComments(request: { repo: string; number: number; run: RowsRun }): RestCommentsRead;
  /**
   * Sets a row's labels to exactly `labels`, in ONE request: a row never holds half of it. THROWS when refused.
   * @param request the row and its labels
   * @param request.repo the repository, as `owner/name`
   * @param request.number the row's number
   * @param request.labels the labels the row is set to carry
   * @param request.run the runner the call is made with
   */
  setRowLabels(request: { repo: string; number: number; labels: readonly string[]; run: RowsRun }): void;
  /**
   * Takes `remove` off a row of `repo` and puts `add` on, in one edit. THROWS when refused.
   * @param request the row and the labels to change
   * @param request.repo the repository, as `owner/name`
   * @param request.number the row's number
   * @param request.remove the labels to take off
   * @param request.add the labels to put on
   * @param request.run the runner the call is made with
   */
  editRowLabels(request: { repo: string; number: number; remove: readonly string[]; add: readonly string[]; run: RowsRun }): void;

  /**
   * The arguments-only runner of this code host's program, made of one that takes the program and its arguments. The operations take the runner of their caller; a caller that holds a {@link CommandRun} makes it here and names no program.
   * @param run the runner that takes the program and its arguments
   */
  argumentsRunOf(run: CommandRun): RowsRun;
  /**
   * A blocker's state and body, or `null` when it cannot be read: an unreadable blocker is an unknown, never an umbrella. Never throws.
   * @param request the blocker to read
   * @param request.number the blocker's number
   * @param request.repo the repository, as `owner/name`
   * @param request.run the runner the read is made with
   */
  blockerRowOf(request: { number: number; repo: string; run: RowsRun }): BlockerRead | null;
  /**
   * The newest `limit` open rows of `repo` as a JSON list of `{ number, title }`, as text. THROWS when the read is refused.
   * @param request the rows to read
   * @param request.repo the repository, as `owner/name`
   * @param request.limit how many rows to read at most
   * @param request.run the runner the read is made with
   */
  newestOpenRowsText(request: { repo: string; limit: number; run: RowsRun }): string;
  /**
   * Sets the single-select option `optionId` of the field `fieldId` of project `projectId` on the board item `itemId`.
   * @param request the option to set
   * @param request.itemId the board item's id
   * @param request.projectId the project's id
   * @param request.fieldId the field's id
   * @param request.optionId the option's id
   * @param request.run the runner the call is made with
   */
  setBoardItemOption(request: { itemId: string; projectId: string; fieldId: string; optionId: string; run: RowsRun }): void;
  /**
   * Files a row from the arguments of the code host's own create command, unchanged, and answers its address, trimmed. THROWS when the code host refuses.
   * @param request the arguments of the create command
   * @param request.argv the arguments, as the create command takes them
   * @param request.run the runner the call is made with
   */
  fileRowFromArguments(request: { argv: string[]; run: RowsRun }): string;
  /**
   * The milestones of `repo`. THROWS when the read is refused or the answer is not a list.
   * @param request the repository to read
   * @param request.repo the repository, as `owner/name`
   * @param request.run the runner the read is made with
   */
  milestonesOf(request: { repo: string; run: RowsRun }): MilestoneRead[];
  /**
   * The titles of the milestones of `repo`, without the blank ones. THROWS when the read is refused.
   * @param request the repository to read
   * @param request.repo the repository, as `owner/name`
   * @param request.run the runner the read is made with
   */
  milestoneTitlesOf(request: { repo: string; run: RowsRun }): string[];
  /**
   * Puts every label of `labels` on row `number` of `repo`, in one edit.
   * @param request the row and its labels
   * @param request.repo the repository, as `owner/name`
   * @param request.number the row's number
   * @param request.labels the labels to put on the row
   * @param request.run the runner the call is made with
   */
  addLabelsToRowIn(request: { repo: string; number: number; labels: string[]; run: RowsRun }): void;
  /**
   * The body of row `number` of `repo`, as the code host prints it. THROWS when the read is refused.
   * @param request the row to read
   * @param request.repo the repository, as `owner/name`
   * @param request.number the row's number
   * @param request.run the runner the read is made with
   */
  bodyTextOfRowIn(request: { repo: string; number: number; run: RowsRun }): string;
  /**
   * The title of the milestone of row `number` of `repo`, as the code host prints it (empty for a row with none). THROWS when the read is refused.
   * @param request the row to read
   * @param request.repo the repository, as `owner/name`
   * @param request.number the row's number
   * @param request.run the runner the read is made with
   */
  milestoneTitleOfRow(request: { repo: string; number: number; run: RowsRun }): string;
  /**
   * Every project item of row `number` of `repo` with its value of the single-select field `field`. THROWS on a refused read or an answer of an unexpected shape.
   * @param request the row to read
   * @param request.repo the repository, as `owner/name`
   * @param request.number the row's number
   * @param request.field the name of the single-select field
   * @param request.run the runner the read is made with
   */
  roadmapItemsOf(request: { repo: string; number: number; field: string; run: RowsRun }): RoadmapItemRead[];
  /**
   * The single-select field `field` of board `boardNumber` of `owner`; `null` when the board has none. THROWS when the board cannot be read.
   * @param request the field to read
   * @param request.owner the owner of the board
   * @param request.boardNumber the number of the board
   * @param request.field the name of the single-select field
   * @param request.run the runner the read is made with
   */
  roadmapFieldOf(request: { owner: string; boardNumber: number; field: string; run: RowsRun }): RoadmapFieldRead | null;

  /**
   * The `blockedBy` edge of row `number` of `repo`, as GitHub answers it. THROWS when the read is refused or is not JSON.
   * @param request the row to read
   * @param request.repo the repository, as `owner/name`
   * @param request.number the row's number
   * @param request.run the runner the read is made with
   */
  blockedByOf(request: { repo: string; number: number; run: RowsRun }): { blockedBy?: { nodes?: { number?: number; state?: string }[] } };
  /**
   * The body and labels of row `number` of `repo`: the argument list the claim's batched read sends. THROWS when the read is refused or is not JSON.
   * @param request the row to read
   * @param request.repo the repository, as `owner/name`
   * @param request.number the row's number
   * @param request.run the runner the read is made with
   */
  bodyAndLabelsOf(request: { repo: string; number: number; run: RowsRun }): { body?: string; labels?: unknown[] };
  /**
   * A held row as B2 reads it: body, labels and `blockedBy` in one call, then the count of its sub-issues in a second. THROWS when either is refused.
   * @param request the row to read
   * @param request.repo the repository, as `owner/name`
   * @param request.number the row's number
   * @param request.run the runner the read is made with
   */
  rowShapeFactsOf(request: { repo: string; number: number; run: RowsRun }): RowShapeFacts;
  /**
   * Whether row `number` of `repo` carries `label`. THROWS when the read is refused: never "not labelled".
   * @param request the row and label to read
   * @param request.repo the repository, as `owner/name`
   * @param request.number the row's number
   * @param request.label the label's name
   * @param request.run the runner the read is made with
   */
  rowCarriesLabel(request: { repo: string; number: number; label: string; run: RowsRun }): boolean;
  /**
   * The newest `limit` open pull requests of `repo` with their reviews, in one call. THROWS when the read is refused.
   * @param request the pull requests to read
   * @param request.repo the repository, as `owner/name`
   * @param request.limit how many pull requests to read at most
   * @param request.run the runner the read is made with
   */
  openPullReviewsOf(request: { repo: string; limit: number; run: RowsRun }): OpenPullReview[];
  /**
   * The commits of pull request `number` of `repo`; none where the answer carries no list. THROWS when the read is refused.
   * @param request the pull request to read
   * @param request.repo the repository, as `owner/name`
   * @param request.number the pull request's number
   * @param request.run the runner the read is made with
   */
  commitsOfPull(request: { repo: string; number: number; run: RowsRun }): PullCommit[];
  /**
   * The pull requests GitHub resolves as closing row `number` of `repo`, oldest first. THROWS when the read is refused or the answer is not that shape.
   * @param request the row to read
   * @param request.repo the repository, as `owner/name`
   * @param request.number the row's number
   * @param request.run the runner the read is made with
   */
  closingPullsOf(request: { repo: string; number: number; run: RowsRun }): ClosingPullRead[];
  /**
   * Every item that cross-references row `number` of `repo`, read to the end of the timeline. THROWS when a read is refused, a page has no end marker, or the timeline does not end.
   * @param request the row to read
   * @param request.repo the repository, as `owner/name`
   * @param request.number the row's number
   * @param request.run the runner the read is made with
   */
  crossReferencingPullsOf(request: { repo: string; number: number; run: RowsRun }): CrossReferencingPull[];
  /**
   * Every path pull request `number` of `repo` changes, read to the end of its file list. THROWS as {@link CodeHostRows.crossReferencingPullsOf} does.
   * @param request the pull request to read
   * @param request.repo the repository, as `owner/name`
   * @param request.number the pull request's number
   * @param request.run the runner the read is made with
   */
  changedPathsOfPull(request: { repo: string; number: number; run: RowsRun }): string[];
  /**
   * Every open pull request of `repo` with the files it changes, its body, labels and branch, in one call. THROWS when the read is refused.
   * @param request the repository to read
   * @param request.repo the repository, as `owner/name`
   * @param request.run the runner the read is made with
   */
  openPullsWithFilesOf(request: { repo: string; run: RowsRun }): OpenPullFiles[];
  /**
   * Every file pull request `number` of `repo` changes, through REST's pages. THROWS when the read is refused.
   * @param request the pull request to read
   * @param request.repo the repository, as `owner/name`
   * @param request.number the pull request's number
   * @param request.run the runner the read is made with
   */
  pullFilePathsOf(request: { repo: string; number: number; run: RowsRun }): string[];
  /**
   * Creates the label `name` in `repo`; creating one that exists is harmless. A refused write THROWS.
   * @param request the label to create
   * @param request.repo the repository, as `owner/name`
   * @param request.name the label's name
   * @param request.run the runner the call is made with
   */
  ensureLabelIn(request: { repo: string; name: string; run: RowsRun }): void;
  /**
   * Puts `label` on row `number` of `repo`. A refused write THROWS.
   * @param request the row and label
   * @param request.repo the repository, as `owner/name`
   * @param request.number the row's number
   * @param request.label the label's name
   * @param request.run the runner the call is made with
   */
  addLabelToRowIn(request: { repo: string; number: number; label: string; run: RowsRun }): void;
  /**
   * What changed in `repo` between commit `sha` and its `main`, or `null` when GitHub cannot say (offline, no token, an unknown commit): never "nothing changed".
   * @param request the commit to compare
   * @param request.repo the repository, as `owner/name`
   * @param request.sha the commit's sha
   * @param request.run the runner the read is made with
   */
  compareShaWithMain(request: { repo: string; sha: string; run: RowsRun }): { status: string; files: string[] } | null;
}
