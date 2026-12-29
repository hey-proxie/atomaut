import type { CodeHostRows } from "../../contracts/code-host-rows.types.ts";
import type { ListedRun, MilestoneRecord } from "../../contracts/code-host-rows/answer-shapes.types.ts";
import type { FakeRowPull } from "../code-host-rows.ts";

/** A Discussion of the edition's category; `categoryId` is the category a created one was filed in. */
export type FakeDiscussion = { id: string; title: string; url: string; body: string; categoryId?: string };

/** A release as the board's draft delivery reads it: whether it is a draft, and the files attached to it. */
export type FakeRelease = { isDraft: boolean; assets: string[] };

/** What the board reads of the world beyond its rows and the label history. */
export type FakeBoard = {
  /** The milestones by repository, as REST states them. */
  milestones: Map<string, MilestoneRecord[]>;
  /** The Discussions of a repository: its id, its categories and the editions in the edition category, newest first. A repository with no entry has no Discussions: a refused read. */
  discussions: Map<string, { repositoryId: string; categories: { id: string; slug: string }[]; editions: FakeDiscussion[] }>;
  /** The releases by `repo@tag`. */
  releases: Map<string, FakeRelease>;
  /** The runs of a workflow by `repo@workflow`, newest first, as `gh run list --json` states them; and when a workflow was registered. */
  workflowRuns: Map<string, ListedRun[]>;
  workflowCreated: Map<string, string | null>;
  /**
   * The `Roadmap` of each row's project items, and the row's parent, by number. A row that holds an entry here is among those the code host can answer for, whether or not the world holds it as a row (a parent in another
   * repository is only an entry); a row the world holds with no entry is boarded nowhere and under no epic; `repo` is the repository an entry lives in where it is not the world's own. Only the first twenty items are answered, with the count of them all, as the code host asks for twenty.
   */
  roadmaps: Map<number, { items: { owner: string; project: number; value: string | null }[]; parent: number | null; repo?: string }>;
  /** The pull requests of a repository other than the world's own (the world's are `world.pulls`), by repository. */
  pullsByRepo: Map<string, FakeRowPull[]>;
  /** A repository the code host refuses every read of (a 502, a 403): the error it throws, by repository. A read of one that is not named here answers what the world holds. */
  refusals: Map<string, Error>;
};

export type Operations = Pick<CodeHostRows, "issuePageOf" | "allMilestonesOf" | "discussionCategoriesOf" | "discussionEditionsOf" | "createDiscussion" | "updateDiscussion" | "draftReleaseOf" | "createDraftRelease" | "uploadReleaseAsset"
  | "rowsListedIn" | "pullsListedIn" | "windowRowsTextOf" | "editionCommentCountOf" | "commentBodiesOfIssue" | "workflowRunListOf" | "workflowCreatedAtOf" | "roadmapFactsOf"
  | "commentAuthorOf" | "headedCommentIdsText" | "orgCommentsSinceOf" | "issuesSinceOf" | "labeledEventsOfRow">;

/** The options of a test's rows listing: how many rows, and the fields to read of each. */
export type RowsListingOptions = { limit?: number; fields?: string };

/** The fields `gh issue list --json` can name that no read of the program takes. */
export type ListedExtras = { url: string; subIssuesSummary: { total: number; completed: number; percentCompleted: number } };
