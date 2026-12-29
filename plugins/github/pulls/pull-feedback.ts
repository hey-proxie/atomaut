import type { PullFeedback, PullQueue, QueueRemoval, ReviewDecision } from "../../../src/plugins/contracts/code-host.ts";
import type { CommentReview, ReviewCommentMatcher } from "../../../src/plugins/contracts/review-comments.types.ts";
import { isWrittenByNamed } from "../account-match.ts";
import type { AsyncGh, Gh, PullAddressParts } from "../index.types.ts";
import { presentFields } from "../present-fields.ts";
import { cancelledChecks, cancelledRequired, checksFrom, failingChecks, pendingRequired, runningChecks, time } from "./pull-check-reading.ts";
import type { AuthorPredicate, ChangedFiles, CheckRollup, CommentReviewFeedback, FeedbackAsk, FeedbackItem, FeedbackWithoutFiles, FilesPage, FlowRequiresReading, ForcePush, Login, PullFeedbackAsk, QueueFeedback, Reading, ReviewDecisionFeedback } from "./pull-feedback.types.ts";
import type { CommentEntryNode, ReviewEntryNode, TimelineNode } from "./pull-node.types.ts";
import type { PullNode, PullSnapshots } from "./pull-snapshot.types.ts";
import { flowGateOf } from "./pull-snapshot/flow-gate.ts";
import { MAX_FILE_PAGES } from "./pull-snapshot/queries.ts";
import { requiredNamesOf, rollupOf } from "./pull-snapshot/required-checks.ts";
export type { FailingCheck, PullFeedback } from "../../../src/plugins/contracts/code-host.ts";
export { cancelledRequired, checksFrom, failingChecks, runningChecks, settledChecks } from "./pull-check-reading.ts";
export type { Check } from "./pull-check-reading.types.ts";
export { MAX_FILE_PAGES } from "./pull-snapshot/queries.ts";




/** A review is feedback when it asks for something: an approval or a dismissed review is not. */
const FEEDBACK_REVIEWS: ReadonlySet<string> = new Set(["COMMENTED", "CHANGES_REQUESTED"]);
/** The reviews that take a side on a commit: the newest of them on the head commit says whether it is approved. */
const VERDICT_REVIEWS: ReadonlySet<string> = new Set(["APPROVED", "CHANGES_REQUESTED"]);
/** GitHub's review decisions, as the board words them. */
export const REVIEW_DECISIONS: Readonly<Record<string, ReviewDecision>> = { APPROVED: "approved", CHANGES_REQUESTED: "changes-requested", REVIEW_REQUIRED: "review-required" };

/**
 * {@link readOwnLogin} without holding the process still.
 * @param run the async reader that asks GitHub, through the plugin's `gh`
 */
export async function readOwnLoginAsync(run: AsyncGh): Promise<string | null> {
  try {
    return loginOfAnswer(await run(["api", "user", "--jq", ".login"]));
  } catch {
    return null;
  }
}

/**
 * The login `gh` printed, trimmed, or null when it printed none.
 * @param answer what `gh api user` printed
 */
const loginOfAnswer = (answer: string): string | null => {
  const login = answer.trim();
  return login === "" ? null : login;
};

/** The login of the account `run` acts as, which is the board's workers' own, or null when it cannot be read. */
export function readOwnLogin(run: Gh): string | null {
  try {
    return loginOfAnswer(run(["api", "user", "--jq", ".login"]));
  } catch {
    return null;
  }
}

/**
 * THE FEEDBACK ON THE PULL REQUEST AT `url`, leaving out what `self` wrote and what `alsoIgnore` wrote, or null for "could not ask": an address that is not a GitHub pull
 * request, a repository `snapshots` cannot read, and an answer without the pull request. Null is never "no feedback". The pull request is the repository's snapshot's, shared with every other reader.
 * @param url the pull request's web address
 * @param self the account whose own feedback is left out
 * @param options the snapshots, the policy and the further accounts and matchers, each named below
 * @param options.snapshots the snapshots of the repositories the pull request is read from
 * @param options.policy the core policy that decides which checks are red and which are settled
 * @param options.alsoIgnore further accounts whose feedback is left out
 * @param options.reviewComments the matchers that name a review comment at the head
 */
export async function readPullFeedback(url: string, self: string, { snapshots, policy, alsoIgnore = [], reviewComments = [] }: PullFeedbackAsk):
  Promise<PullFeedback | null> {
  const pull = pullOf(url);
  if (pull === null) return null;
  return feedbackOrNull(pull, snapshots, { self, policy, alsoIgnore, reviewComments });
}

/** The feedback on `pull` from `snapshots` as `ask` says, or null when the read fails or the answer is of an unexpected shape. */
async function feedbackOrNull(pull: PullAddressParts, snapshots: PullSnapshots, ask: FeedbackAsk): Promise<PullFeedback | null> {
  try {
    return await feedbackFromSnapshot(pull, snapshots, ask);
  } catch {
    return null;
  }
}

/** The feedback on `pull` from `snapshots` as `ask` says, or null when the snapshot has no such pull request. THROWS for a read that fails or an answer of an unexpected shape. */
async function feedbackFromSnapshot(pull: PullAddressParts, snapshots: PullSnapshots, ask: FeedbackAsk): Promise<PullFeedback | null> {
  const repository = `${pull.owner}/${pull.repo}`;
  const read = await snapshots.pull(repository, pull.number);
  const pr = read?.node;
  if (read === null || pr === undefined || typeof pr.state !== "string") return null;
  const files = await changedFiles(pull, pr.files, snapshots);
  const flowRequires = await flowRequiresOf({ snapshots, repository, pr, flow: read.flow });
  return { ...feedbackOf(pr, ask, flowRequires), ...commentReviewFeedback(pr, ask.reviewComments), files: files.paths, filesComplete: files.complete };
}

/**
 * The owner, repository and number of a GitHub pull request's web address, or null for any other address.
 * @param url the address to read
 */
export function pullOf(url: string): PullAddressParts | null {
  const match = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)\/?$/.exec(url);
  return match === null ? null : { owner: match[1], repo: match[2], number: Number(match[3]) };
}

/**
 * The checks the repository's flow requires where GitHub names none: `gate` in a merge-bot repository, the pull request that adds the bot included, else none. A rollup of more than one page is not read in full, so `gate` could be on a page not read and
 * every check past it would stop counting: it is read as one without the flow, which counts the checks seen, as `reviews/reviews.ts` does. Where GitHub names a required check the flow is not asked at all: the required checks decide, and the head's file is not read.
 * @param reading what is read: the snapshots, the repository, the pull request's node and the repository's flow
 */
async function flowRequiresOf(reading: FlowRequiresReading): Promise<string[]> {
  const { snapshots, repository, pr, flow } = reading;
  const { checks, cut } = rollupOf(pr);
  return cut || checks.some((check) => check?.isRequired === true) ? [] : await flowGateOf(snapshots, repository, { node: pr, flow });
}

const isFilesPage = (page: unknown): page is FilesPage =>
  page !== null && typeof page === "object" && "nodes" in page && Array.isArray(page.nodes) && page.nodes.every((file: unknown) => typeof file === "object" && file !== null && "path" in file && typeof file.path === "string")
  && "pageInfo" in page && page.pageInfo !== null && typeof page.pageInfo === "object" && "hasNextPage" in page.pageInfo && typeof page.pageInfo.hasNextPage === "boolean";

/**
 * Every file the pull request changes: the page the first read returned, then the pages after it, one read each, up to {@link MAX_FILE_PAGES}.
 * `complete` is true only when the last page read says no page follows. A page that is missing or of another shape, the first included, and pages
 * left past the cap, leave it false with the paths read so far: files not seen are unknown, never none. A page that cannot be read throws, so the
 * read is no reading at all. The pages after the first are read through the snapshots (`pulls/pull-snapshot.ts`).
 * @param pull the pull request whose changed files are read
 * @param first the first page of its changed files, as the read answered it
 * @param snapshots the snapshots the later pages are read through
 */
export async function changedFiles(pull: PullAddressParts, first: unknown, snapshots: PullSnapshots): Promise<ChangedFiles> {
  const paths: string[] = [];
  let pages = 1;
  let step = readFilesPage(first, pages, paths);
  while (typeof step === "string") {
    pages += 1;
    step = readFilesPage(await morePageOf(snapshots, pull, step), pages, paths);
  }
  return step;
}

/** Adds the paths of `page`, the number `pages` of the pages read so far, to `paths`: the end cursor of the page after it when one is to be read, else what {@link changedFiles} answers. */
function readFilesPage(page: unknown, pages: number, paths: string[]): ChangedFiles | string {
  if (!isFilesPage(page)) return { paths, complete: false };
  paths.push(...page.nodes.map((file) => file.path));
  if (!page.pageInfo.hasNextPage) return { paths, complete: true };
  if (pages >= MAX_FILE_PAGES || typeof page.pageInfo.endCursor !== "string") return { paths, complete: false };
  return page.pageInfo.endCursor;
}

/** The page of the changed files of `pull` that follows `cursor`, read through `snapshots`. THROWS for an answer that is no object. */
async function morePageOf(snapshots: PullSnapshots, pull: PullAddressParts, cursor: string): Promise<unknown> {
  const page = await snapshots.moreFiles(`${pull.owner}/${pull.repo}`, pull.number, cursor);
  if (page === null || typeof page !== "object") throw new Error("a page of the changed files did not answer");
  return page;
}

/** Whether `review` takes a side on commit `head`, and an author `isCounted` counts wrote it. A review on an earlier commit says nothing of this one. */
const isVerdictOn = (review: ReviewEntryNode, head: string, isCounted: AuthorPredicate): boolean =>
  VERDICT_REVIEWS.has(String(review.state)) && review.commit?.oid === head && isCounted(review.author ?? null);

/**
 * The latest of some times, or null when none is known.
 * @param times the times, in milliseconds, or null where one is not known
 */
const latestOf = (times: readonly (number | null)[]): number | null => {
  const known = times.filter((at): at is number => at !== null);
  return known.length === 0 ? null : Math.max(...known);
};

/**
 * A bot's login as GraphQL gives it (`ci-bot`) and as REST and the web give it (`ci-bot[bot]`): one account either way.
 * @param login the login as it was given
 */
const accountOf = (login: string): string => login.replace(/\[bot\]$/, "");

/**
 * The review comment at the head (contract 4.2): the newest conversation comment by an account a matcher names whose body, trimmed, starts with that matcher's text, posted or LAST EDITED after the head arrived. A CI review
 * often posts a placeholder and edits it in place when it finishes, so the later of the two times is the comment's. Left out when no matcher is given, when the answer does not say when the head arrived, or when none is there.
 * @param pr the pull request's node as the query answers it
 * @param matchers the matchers that name a review comment
 */
export function commentReviewFeedback(pr: PullNode, matchers: readonly ReviewCommentMatcher[]): CommentReviewFeedback {
  const head = typeof pr.headRefOid === "string" ? pr.headRefOid : null;
  if (head === null || matchers.length === 0) return {};
  const arrived = headArrivedAt(pr, head);
  if (arrived === null) return {};
  const newest = newestReviewOf(pr, matchers, arrived);
  return newest === null ? {} : { commentReviewAtHead: newest };
}

/**
 * The newest review comment at the head among the conversation comments of `pr`, or null when none is.
 * @param pr the pull request's node as the query answers it
 * @param matchers the matchers that name a review comment
 * @param arrived the time the head arrived, in milliseconds
 */
function newestReviewOf(pr: PullNode, matchers: readonly ReviewCommentMatcher[], arrived: number): CommentReview | null {
  const reviews = (pr.comments?.nodes ?? []).flatMap((comment): CommentReview[] => {
    const review = reviewAfter(comment, arrived);
    return review !== null && isReviewComment(review.author, comment.body as string, matchers) ? [review] : [];
  });
  let newest: CommentReview | null = null;
  for (const review of reviews) if (newest === null || review.at > newest.at) newest = review;
  return newest;
}

/**
 * Whether a comment `login` wrote with the body `body` is one a matcher names: its author, a bot's `[bot]` ending aside, and the start of its body once trimmed.
 * @param login the comment's author's login
 * @param body the comment's body
 * @param matchers the matchers that name a review comment
 */
function isReviewComment(login: string, body: string, matchers: readonly ReviewCommentMatcher[]): boolean {
  const account = accountOf(login);
  const text = body.trim();
  return matchers.some(({ author, startsWith }) => account === accountOf(author) && text.startsWith(startsWith));
}

/**
 * When the head arrived on the branch, or null when the answer does not say (contract 4.2). GitHub's GraphQL gives no time for an ordinary push (`pushedDate` is deprecated and answers null), so this is the later of
 * the head commit's own time (`committedDate`), which no push can precede, and the time of a force-push that left the branch at the head, which is when a rebased or an older commit arrived. The commit is the last
 * of the commits connection, which can lag the branch for a few seconds after a push, so its time counts only when it is the head.
 * @param pr the pull request's node as the query answers it
 * @param head the head commit's id
 */
export function headArrivedAt(pr: PullNode, head: string): number | null {
  const commit = pr.commits?.nodes?.at(-1)?.commit;
  const committed = commit?.oid === head ? time(commit.committedDate ?? null) : null;
  const nodes: readonly (ForcePush | null)[] = Array.isArray(pr.timelineItems?.nodes) ? pr.timelineItems.nodes.map((node: unknown) => presentFields<ForcePush | null>(node)) : [];
  const forcePushes = nodes.flatMap((node) => (node?.__typename === "HeadRefForcePushedEvent" && node.afterCommit?.oid === head ? [time(node.createdAt ?? null)] : []));
  return latestOf([committed, ...forcePushes]);
}

/**
 * A conversation comment as a review, when it has an author and a body and was posted or last edited after `arrived`; null otherwise. PURE.
 * @param comment the conversation comment
 * @param arrived the time the head arrived, in milliseconds
 */
function reviewAfter(comment: CommentEntryNode, arrived: number): CommentReview | null {
  const login = comment.author?.login;
  const at = latestOf([time(comment.createdAt ?? null), time(comment.lastEditedAt ?? null)]);
  const isReadable = typeof login === "string" && typeof comment.body === "string";
  if (!isReadable || at === null || at <= arrived) return null;
  return { author: login, at, url: typeof comment.url === "string" ? comment.url : "" };
}

/**
 * The queue's part of the feedback: left out when the host did not say.
 * @param pr the pull request's node as the query returns it
 */
const queueFeedback = (pr: PullNode): QueueFeedback => {
  const queue = queueOf(pr);
  return queue === undefined ? {} : { queue };
};

/**
 * Whether a node of the timeline is the merge queue removing the pull request.
 * @param node the timeline's node
 */
const isRemoval = (node: TimelineNode): boolean => node?.__typename === "RemovedFromMergeQueueEvent";

/**
 * What the merge queue did to the pull request, from the query's timeline (contract 1.21), or undefined when the answer carries none, which is "the host did not say" and never "no removals". The timeline holds only removals, commits and
 * force-pushes, oldest first, so the removals since the head last moved are the ones after the last node that is not a removal. A pull request in the queue now has a `mergeQueueEntry`.
 * @param pr the pull request's node as the query returns it
 */
export function queueOf(pr: PullNode): PullQueue | undefined {
  const nodes = pr.timelineItems?.nodes;
  if (!Array.isArray(nodes)) return undefined;
  const lastPush = nodes.findLastIndex((node) => !isRemoval(node));
  const removals = nodes.slice(lastPush + 1).map((node): QueueRemoval => ({
    at: time(node.createdAt ?? null) ?? 0, reason: typeof node.reason === "string" ? node.reason : "unknown", actor: typeof node.actor?.login === "string" ? node.actor.login : null,
    groupCommit: typeof node.beforeCommit?.oid === "string" ? node.beforeCommit.oid : null,
  }));
  return { queued: pr.mergeQueueEntry !== null && pr.mergeQueueEntry !== undefined, removals };
}

/**
 * The feedback in one pull request as the query returns it, its files aside. Throws on an answer of another shape, which the caller reads as no reading.
 * The head is the branch's own, since the commits connection can lag the ref by a few seconds after a push. A rollup cut at 100 may hide a red or running required run, so nothing is said to be only cancelled then.
 * The `armed` field is left out when the answer carries no `autoMergeRequest`, which means the host did not say; a pull request with auto-merge off has it as null.
 * @param pr the pull request's node as the query returns it
 * @param ask what is asked: the account whose own feedback is left out, the accounts left out too, and the policy
 * @param flowRequires the checks the repository's flow requires where GitHub names none
 */
function feedbackOf(pr: PullNode, ask: FeedbackAsk, flowRequires: readonly string[]): FeedbackWithoutFiles {
  const { checks: answered, cut: rollupCut } = rollupOf(pr) as CheckRollup;
  const contexts = checksFrom(answered);
  const red = failingChecks(contexts, ask.policy, flowRequires);
  const reading: Reading = { pr, ask, others: othersOf(ask), head: typeof pr.headRefOid === "string" ? pr.headRefOid : null, contexts, rollupCut, red, flowRequires };
  return { ...activityOf(reading), ...pullStateOf(reading), ...reviewOf(reading), ...waitOf(reading) };
}

/**
 * The author test of the feedback: an author that has a login and is none of the accounts the ask leaves out.
 * @param ask what is asked: the account left out, the accounts left out too, and the policy
 */
const othersOf = (ask: FeedbackAsk): AuthorPredicate => (author: Login): boolean => isOtherThan(author, [ask.self, ...ask.alsoIgnore]);

/** Whether `author` has a login and is none of the accounts `leftOut`, an App under either of GitHub's spellings. */
const isOtherThan = (author: Login, leftOut: readonly string[]): boolean => author?.login !== undefined && !isWrittenByNamed({ author }, leftOut);

function activityOf(reading: Reading): Pick<PullFeedback, "state" | "feedbackAt" | "authors" | "failing" | "failures" | "failedAt"> {
  const items = feedbackItems(reading.pr, reading.others);
  const failing = reading.red.filter(({ counted }) => counted);
  return {
    state: stateOf(reading.pr),
    feedbackAt: newestOf(items.map(({ at }) => at)),
    authors: [...new Set(items.toSorted((a, b) => (b.at ?? 0) - (a.at ?? 0)).map(({ author }) => author))],
    failing: failing.map(({ name }) => name),
    failures: reading.red.map(({ name, detailsUrl }) => ({ name, detailsUrl })),
    failedAt: newestOf(failing.map(({ at }) => at)),
  };
}

function pullStateOf(reading: Reading): Pick<PullFeedback, "conflicting" | "behind" | "blocked" | "cancelledRequired" | "armed" | "mergeable"> {
  const { pr } = reading;
  return {
    conflicting: pr.mergeable === "CONFLICTING" || pr.mergeStateStatus === "DIRTY",
    behind: pr.mergeStateStatus === "BEHIND",
    blocked: pr.mergeStateStatus === "BLOCKED",
    cancelledRequired: reading.rollupCut ? [] : cancelledRequired(reading.contexts),
    ...(pr.autoMergeRequest !== undefined && { armed: pr.autoMergeRequest !== null }),
    mergeable: pr.mergeable === "MERGEABLE",
  };
}

function reviewOf(reading: Reading): Pick<PullFeedback, "head" | "approvedAtHead" | "base" | "reviewDecision" | "verdictAtHead"> {
  const { pr, head } = reading;
  return {
    head,
    approvedAtHead: isApprovedAtHeadOf(pr, head, reading.others),
    base: typeof pr.baseRefName === "string" ? pr.baseRefName : null,
    ...reviewDecisionOf(pr),
    verdictAtHead: verdictAtHeadOf(pr, head, reading.ask.self) ?? "none",
  };
}

function waitOf(reading: Reading): Pick<PullFeedback, "pendingRequired" | "running" | "cancelled" | "body" | "queue"> {
  const { pr, contexts, ask, flowRequires } = reading;
  return {
    pendingRequired: pendingRequired(contexts, ask.policy, { flowRequires, red: new Set(reading.red.map(({ name }) => name)) }),
    running: runningChecks(contexts, new Set([...requiredNamesOf(pr.baseRef), ...flowRequires])),
    cancelled: cancelledChecks(contexts, ask.policy),
    body: typeof pr.body === "string" ? pr.body : "",
    ...(pr.lastEditedAt !== undefined && { bodyEditedAt: time(pr.lastEditedAt) ?? "never" }),
    ...(pr.isCrossRepository === true && { fromFork: true }),
    ...queueFeedback(pr),
  };
}

/**
 * The newest of some times, or null when none is known.
 * @param times the times, in milliseconds, or null where one is not known
 */
const newestOf = (times: (number | null)[]): number | null => {
  let newest: number | null = null;
  for (const at of times) if (isNewerTime(at, newest)) newest = at;
  return newest;
};

/**
 * Whether `at` is a time and is later than `than`, where a time that is not known is never later.
 * @param at the time to judge
 * @param than the time it is judged against, or null when none is known yet
 */
const isNewerTime = (at: number | null, than: number | null): boolean => at !== null && (than === null || at > than);

/** The feedback items of `pr`: the reviews that ask for something and the conversation comments of the authors `isOtherAuthor` lets, each with its time and its author's login. */
function feedbackItems(pr: PullNode, isOtherAuthor: AuthorPredicate): FeedbackItem[] {
  const reviews = (pr.reviews?.nodes ?? []).filter((r) => FEEDBACK_REVIEWS.has(String(r.state)) && isOtherAuthor(r.author ?? null))
    .map((r) => ({ at: time(r.submittedAt ?? null), author: r.author?.login ?? "" }));
  const comments = [...(pr.comments?.nodes ?? []), ...(pr.reviewThreads?.nodes ?? []).flatMap((t) => t.comments?.nodes ?? [])]
    .filter((c) => isOtherAuthor(c.author ?? null))
    .map((c) => ({ at: time(c.createdAt ?? null), author: c.author?.login ?? "" }));
  return [...reviews, ...comments];
}

/** The state of `pr` as the board words it: `merged`, `closed`, or `open`. */
function stateOf(pr: PullNode): "merged" | "closed" | "open" {
  return pr.state === "MERGED" ? "merged" : (pr.state === "CLOSED" ? "closed" : "open");
}

/** Whether the head of `pr` is approved: the newest review that rules on `head` says so, counting only the authors `isOtherAuthor` lets. */
function isApprovedAtHeadOf(pr: PullNode, head: string | null, isOtherAuthor: AuthorPredicate): boolean {
  return head !== null && verdictAt(pr.reviews?.nodes ?? [], head, isOtherAuthor) === "approved";
}

/** The review decision of `pr` as the board words it, or nothing when the answer carries none or names one this does not know: absent is not the same as null, which is a branch that requires no review. */
function reviewDecisionOf(pr: PullNode): ReviewDecisionFeedback {
  return pr.reviewDecision === null || Object.hasOwn(REVIEW_DECISIONS, String(pr.reviewDecision)) ? { reviewDecision: pr.reviewDecision === null ? null : REVIEW_DECISIONS[String(pr.reviewDecision)] } : {};
}

/** What the newest review that rules on `head` says of the head of `pr`, counting every author but the workers' own `self`, which does not count for readiness. */
function verdictAtHeadOf(pr: PullNode, head: string | null, self: string): "approved" | "changes-requested" | null {
  return head === null ? null : verdictAt(pr.reviews?.nodes ?? [], head, (author) => isOtherThan(author, [self]));
}

/**
 * What the newest review that {@link isVerdictOn} commit `head` says, or null when none does.
 * @param reviews the reviews of the pull request
 * @param head the head commit's id
 * @param isCounted whether an author's review counts
 */
function verdictAt(reviews: readonly ReviewEntryNode[], head: string, isCounted: AuthorPredicate): "approved" | "changes-requested" | null {
  const at = (review: ReviewEntryNode): number => time(review.submittedAt ?? null) ?? 0;
  const ruling = reviews.filter((review) => isVerdictOn(review, head, isCounted));
  let newest: ReviewEntryNode | null = null;
  for (const review of ruling) if (newest === null || at(review) >= at(newest)) newest = review;
  if (newest === null) return null;
  return newest.state === "APPROVED" ? "approved" : "changes-requested";
}
