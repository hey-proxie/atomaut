import { MERGE_BOT_FILE } from "../../merge-flow/merge-flow/workflow-files.ts";
import { laterPageQuery } from "../rollup-pages.ts";

/**
 * How many pull requests one page of the open list holds, and the most pages read. THE PAGE IS SMALL ON PURPOSE: GitHub charges a GraphQL query by the most nodes it could return, and the threads of a pull request's review (`reviewThreads`, each with its comments) are most of it, so a page of 50
 * cost 29 of the hour's 5,000 points measured on 2026-10-28 (a repository with 8 open pull requests) and a page of 10 costs 6. A repository with more open pull requests than the pages hold is read in part, and says so (`complete`).
 */
const PAGE = 10;

/** How much of each list one read takes, newest last: only the newest of each counts, so a long history is not read. */
const LAST = 50;

/** How many of the pull request's newest removals from the merge queue, commits and force-pushes one read takes: the removals since the head last moved are the trailing run of them. */
const QUEUE_WINDOW = 20;

/** The most pages of changed files one read takes: a pull request beyond this many files is read in part, and says so. */
export const MAX_FILE_PAGES = 10;

const AUTHOR = "author { login __typename }";

/** What the query cost and what is left of the allowance, which GitHub does not charge for (`spend.ts`, HEY-692). */
const SPENT = "rateLimit { cost remaining limit resetAt }";

/** How many of the pull request's newest events a person's hold is read from. The work gate's read takes the same (`rows/pulls/armed-state.ts`). */
export const HOLD_WINDOW = 100;

/** HEY-305: what a person's hold is read from, in a connection of its own: `queueOf` reads every node of the other one. */
const HOLD_EVENTS = `holdEvents: timelineItems(last: ${HOLD_WINDOW}, itemTypes: [CONVERT_TO_DRAFT_EVENT, READY_FOR_REVIEW_EVENT, ADDED_TO_MERGE_QUEUE_EVENT, REMOVED_FROM_MERGE_QUEUE_EVENT, PULL_REQUEST_COMMIT, HEAD_REF_FORCE_PUSHED_EVENT, PULL_REQUEST_REVIEW, AUTO_MERGE_ENABLED_EVENT, AUTO_SQUASH_ENABLED_EVENT, AUTO_REBASE_ENABLED_EVENT, AUTO_MERGE_DISABLED_EVENT]) { nodes {
    __typename
    ... on ConvertToDraftEvent { createdAt actor { login } }
    ... on ReadyForReviewEvent { createdAt actor { login } }
    ... on AddedToMergeQueueEvent { createdAt actor { login } }
    ... on RemovedFromMergeQueueEvent { createdAt reason actor { login } beforeCommit { oid } }
    ... on HeadRefForcePushedEvent { createdAt }
    ... on PullRequestReview { state commit { oid } }
    ... on AutoMergeEnabledEvent { createdAt actor { login } }
    ... on AutoSquashEnabledEvent { createdAt actor { login } }
    ... on AutoRebaseEnabledEvent { createdAt actor { login } }
    ... on AutoMergeDisabledEvent { createdAt actor { login } }
  } }`;

/** What is asked of each check of a head's rollup, on its first page and on every later one. */
const CHECK_FIELDS = `
    __typename
    ... on CheckRun { name status conclusion startedAt completedAt detailsUrl }
    ... on StatusContext { context state createdAt targetUrl }
  `;

/** The page of a head's checks after a cursor, asked by commit (`pulls/rollup-pages.ts`). */
export const CHECKS_QUERY = laterPageQuery(CHECK_FIELDS);

/** What is asked of each pull request. THE SHAPE `pulls/pull-feedback.ts` has always read, with the pull request's own fields (`number`, `url`, `title`, `headRefName`, `isDraft`, `isCrossRepository`, `author`) and the replies' text beside it. */
const PULL_SELECTION = `
  number url state title body isDraft isCrossRepository headRefName headRefOid baseRefName updatedAt lastEditedAt
  ${AUTHOR}
  reviewDecision mergeable mergeStateStatus
  mergeQueueEntry { state position }
  autoMergeRequest { enabledAt }
  labels(first: 50) { pageInfo { hasNextPage } nodes { name } }
  timelineItems(last: ${QUEUE_WINDOW}, itemTypes: [REMOVED_FROM_MERGE_QUEUE_EVENT, PULL_REQUEST_COMMIT, HEAD_REF_FORCE_PUSHED_EVENT]) { nodes {
    __typename
    ... on RemovedFromMergeQueueEvent { createdAt reason actor { login } beforeCommit { oid } }
    ... on HeadRefForcePushedEvent { createdAt afterCommit { oid } }
  } }
  ${HOLD_EVENTS}
  files(first: 100) { pageInfo { hasNextPage endCursor } nodes { path } }
  reviews(last: ${LAST}) { nodes { state submittedAt body url ${AUTHOR} commit { oid } } }
  comments(last: ${LAST}) { nodes { createdAt lastEditedAt body url ${AUTHOR} } }
  reviewThreads(last: ${LAST}) { nodes { isResolved comments(last: 20) { nodes { createdAt body url path line ${AUTHOR} } } } }
  baseRef { rules(first: 50) { nodes { type parameters { ... on RequiredStatusChecksParameters { requiredStatusChecks { context } } } } } branchProtectionRule { requiredStatusChecks { context } } }
  commits(last: 1) { nodes { commit { oid committedDate statusCheckRollup { contexts(first: 100) { pageInfo { hasNextPage endCursor } nodes {${CHECK_FIELDS}} } } } } }`;

/** What is asked of the repository itself: whether it is private, and whether its default branch holds the merge bot (`merge-flow/merge-flow/merge-bot.ts`). */
const REPOSITORY_SELECTION = `isPrivate ${MERGE_BOT_FILE}`;

export const LIST_QUERY = `query($owner: String!, $repo: String!, $after: String) { ${SPENT} repository(owner: $owner, name: $repo) { ${REPOSITORY_SELECTION}
  pullRequests(states: OPEN, first: ${PAGE}, after: $after, orderBy: {field: CREATED_AT, direction: ASC}) { pageInfo { hasNextPage endCursor } nodes {${PULL_SELECTION}
  } }
} }`;

export const ONE_QUERY = `query($owner: String!, $repo: String!, $number: Int!) { ${SPENT} repository(owner: $owner, name: $repo) { ${REPOSITORY_SELECTION}
  pullRequest(number: $number) {${PULL_SELECTION}
  }
} }`;

/** The page of changed files after `cursor`, read the same way as the first page of a pull request. */
export const FILES_QUERY = `query($owner: String!, $repo: String!, $number: Int!, $cursor: String!) { ${SPENT} repository(owner: $owner, name: $repo) { pullRequest(number: $number) {
  files(first: 100, after: $cursor) { pageInfo { hasNextPage endCursor } nodes { path } }
} } }`;
