// @ts-check
/**
 * It imports nothing: the pool calls it, and the page only prints the text it returns.
 */

/** A verdict word the reviewer's reviews carry: its approval, its requested changes, its `needs a decision` comment, or a review a person dismissed. */
export type ReviewWord = "approved" | "changes requested" | "needs a decision" | "dismissed";

/**
 * What the pool read about one open pull request at its current head: the head, whether its checks have settled green, whether a reviewer is live for
 * that head, the verdict the reviewer posted on that head, the newest verdict on an earlier head, why the last start was refused (null when it was not), and
 * the verdict that is not on the pull request, as the pool says it (null when none), and the expired claim this instance took over on this head, as the pool
 * says it (absent when it took none). `rereview` is set while a re-review of the head is under way, asked by a reply to the reviewer's block with no new commit. `unclaimed` is set
 * when the head's claim could not be written: its `reason` is GitHub's, and `started` is whether the reviewer runs anyway (this instance is the only one seen) or none was started.
 * `dialog` is the first line of the dialog the reviewer is stopped on and the board cannot answer; it is absent on a look that finds none.
 */
export type PullRead = Readonly<{
  head: string;
  settled: boolean;
  reviewing: boolean;
  verdict: ReviewWord | null;
  earlier: Readonly<{ head: string; word: ReviewWord }> | null;
  refusal: string | null;
  unposted: string | null;
  tookOver?: string;
  rereview?: boolean;
  unclaimed?: Readonly<{ reason: string; started: boolean }>;
  dialog?: string;
  /** The reviewer's `needs a decision` verdict a person has yet to answer, its whole text; absent on a look that finds none. */
  decision?: string;
}>;

/** The start of every refusal of a checkout that could not be made or is not at its head: what tells it from the other refusals of a reviewer's start. */
export const CHECKOUT_REFUSAL_PREFIX = "no review checkout";

/** The line a pull request's review reads while its reviewer is stopped on a dialog the board cannot answer, `first` being the dialog's first line. */
export const reviewerDialogLine = (first: string): string => `the reviewer stopped on a dialog it cannot answer: "${first}"`;

/** What each open pull request's line says on a machine where reviews are required and the reviewer is off. */
export const REVIEWER_OFF_LINE = "waiting on the reviewer (off)";

/** What a pull request the board opened says while the reviewer is on and has not read it yet: the map of pull requests lists every open pull request of a ticket in any phase. */
export const NOT_READ_LINE = "not read yet";

/** What each of a run's open pull requests says on a machine that is not required to have a reviewer and has none: people review there. */
export const AWAITING_PERSON_LINE = "awaiting your review";

/** The banner the board shows while reviews are required and the reviewer is off. */
export const REVIEWER_OFF_BANNER = "Reviews are required and the reviewer is off";

/**
 * The banner the board shows, or null: only a machine where reviews are required and the reviewer is off has one (`off-required`). Where they are not required and there is none
 * (`none`), nothing extra is shown anywhere. `reviewer` is `/api/config`'s `reviewer` state, absent from an instance that does not send it.
 */
export function reviewerBanner(reviewer: string | undefined): string | null {
  return reviewer === "off-required" ? REVIEWER_OFF_BANNER : null;
}

/** What a run that could be published says when its machine's publisher is installed and disabled. */
export const PUBLISHING_OFF_LINE = "publishing off";


/**
 * The first eight characters of a commit, as the board shows one.
 * @param head the full commit id
 */
export const shortHead = (head: string): string => head.slice(0, 8);

/**
 * The line a pull request's review state reads as. `null` read is a pull request whose state could not be read. In order: a reviewer stopped on a dialog it cannot answer says so, ahead of every state it is also in; a re-review a reply asked for is
 * `re-review asked by reply` at the head, until it posts or ends; a reviewer live for the head is `reviewing`, and says the claim it took over, if it took one, or that it runs without a claim;
 * a start refused because the claim could not be written says `cannot claim for review: <reason>`, ahead of a verdict, so a re-review that cannot be claimed is seen too; a verdict on the head is its word; a newest `changes requested` on an earlier head says the
 * new head is not reviewed yet; checks not settled say so; a refused start says why; otherwise the head is awaiting review.
 * @param read what the pool read about the pull request, or null when its state could not be read
 */
export function pullReviewText(read: PullRead | null): string {
  if (read === null) return "review state not read";
  if (read.dialog !== undefined) return reviewerDialogLine(read.dialog);
  if (read.rereview === true) return rereviewLine(read);
  const reviewing = reviewingLine(read);
  if (reviewing !== null) return reviewing;
  if (read.verdict !== null) return verdictLine(read);
  if (read.earlier?.word === "changes requested") return `changes requested at ${shortHead(read.earlier.head)}, new head ${shortHead(read.head)} not yet reviewed`;
  if (!read.settled) return `waiting for checks at ${shortHead(read.head)}`;
  if (read.refusal !== null) return `not reviewed: ${read.refusal}`;
  return `awaiting review at ${shortHead(read.head)}`;
}

/** How every line of a re-review a reply asked for starts. */
const REREVIEW_PREFIX = "re-review asked by reply at ";

/** Whether `line`, a pull request's review line as {@link pullReviewText} words it, says a re-review of its head is under way. A reviewer stopped on a dialog says that instead, and is not one. PURE. */
export const isRereviewLine = (line: string | undefined): boolean => line?.startsWith(REREVIEW_PREFIX) === true;

/**
 * The line a re-review a reply asked for reads as, at the head, naming the note it runs under: the claim it runs without or the one it took over.
 * @param read the pull request's review state, with `rereview` set
 */
function rereviewLine(read: PullRead): string {
  const note = read.unclaimed?.started === true ? `reviewing without a claim: ${read.unclaimed.reason}` : read.tookOver;
  return `${REREVIEW_PREFIX}${shortHead(read.head)}${note === undefined ? "" : ` (${note})`}`;
}

/**
 * The line a reviewer live for the head reads as: `reviewing`, naming the claim it took over or that it runs without a claim; or, when the claim could not be written,
 * why the start was refused. `null` when the reviewer is not live for the head and no claim refusal stands.
 * @param read the pull request's review state
 */
function reviewingLine(read: PullRead): string | null {
  if (read.reviewing && read.unclaimed?.started === true) return `reviewing without a claim: ${read.unclaimed.reason}`;
  if (read.reviewing) return read.tookOver === undefined ? "reviewing" : `reviewing (${read.tookOver})`;
  if (read.unclaimed?.started === false) return `cannot claim for review: ${read.unclaimed.reason}`;
  return null;
}

/**
 * The line the verdict on the head reads as: `changes requested` at the head, or the verdict's own word at it.
 * @param read the pull request's review state, with a verdict on its head
 */
function verdictLine(read: PullRead): string {
  return read.verdict === "changes requested" ? `changes requested at ${shortHead(read.head)}` : `${read.verdict} at ${shortHead(read.head)}`;
}

/**
 * The one line the board shows above its runs while some pull request cannot be claimed for review, or runs without a claim, or null while none does. It is one line however many pull requests
 * are affected: the reasons are named once each and the pull requests counted. It is derived from what the pool read, so it lasts exactly as long as some pull request is in that state.
 * @param reads what the pool read of each open pull request
 */
export function claimWarning(reads: Iterable<PullRead>): string | null {
  const refused = new Map<string, number>();
  const alone = new Map<string, number>();
  for (const { unclaimed } of reads) {
    if (unclaimed !== undefined) countReason(unclaimed.started ? alone : refused, unclaimed.reason);
  }
  const parts = [
    ...(refused.size === 0 ? [] : [`Reviews cannot be claimed on GitHub: ${reasonsSaid(refused)}.`]),
    ...(alone.size === 0 ? [] : [`Reviews start without a claim on GitHub: ${reasonsSaid(alone)}; no other instance is seen.`]),
  ];
  return parts.length === 0 ? null : `${parts.join(" ")} Run atomaut doctor.`;
}

const countReason = (counts: Map<string, number>, reason: string): void => {
  counts.set(reason, (counts.get(reason) ?? 0) + 1);
};

const reasonsSaid = (reasons: Map<string, number>): string => `${[...reasons.keys()].join("; ")} (${plural([...reasons.values()].reduce((sum, n) => sum + n, 0), "pull request")})`;

const plural = (count: number, noun: string): string => `${count} ${noun}${count === 1 ? "" : "s"}`;
