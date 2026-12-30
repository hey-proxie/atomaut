// @ts-check
/**
 * Lists the pull requests whose approval is older than their head and that no reviewer is working on.
 *
 * THE DETECTOR ({@link syncApprovalCoverage}) lists what this does not unstick, whatever the cause: a pull request whose newest approval by the reviewer is at an older commit than its head, with no review at the head and no reviewer started
 * for it, for more than `needs_attention`'s {@link STUCK_MINUTES}. The clock is read from GitHub, the head's first check run to start (CI starting on the head is the push), so a restart of the board neither loses nor restarts it.
 */
import { ZERO_DATE } from "../../../ci/newest-check-run.ts";
import type { RollupEntry } from "../../../ci/newest-check-run.types.ts";
import { STUCK_MINUTES } from "../../../mcp/attention/stuck-limit.ts";
import type { Review, ReviewState } from "../../../plugins/contracts/code-host/review.types.ts";
import { loadSignals, setSignals } from "../../board-signals/store.ts";
import type { BoardSignal } from "../../board-signals/store.types.ts";
import { pullLabel } from "../../board-view/pull-label.ts";
import { isBoardStopping, untilStop } from "../../pool/board-stop.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { heldBy } from "../../pool/standoff/pool-standoff/rereview-record.ts";
import { isReviewerAuthor,isReviewPostedAt } from "../../reviewer-port/reviewer-port.ts";
import { repositoryLead } from "../../ticketless-pulls/detect.ts";
import { reviewedRepositories } from "../../ticketless-pulls/sweep.ts";
import type { WatchedRepositories } from "../../ticketless-pulls/sweep.types.ts";
import { rollupOf,SHORT_HEAD } from "./refusal-check.ts";
import type { Looked, Reading } from "./stale-approval-signals.types.ts";

const MINUTE_MS = 60_000;

/**
 * Writes the `approval-coverage` signals of the board `ctx`: each open pull request of the reviewer's repositories (`reviewedRepositories`, or `repositoriesOf` where a test names them) that {@link approvalCoverageSignal} lists. Only a board
 * with a reviewer reads them, as the reviewer's own sweep does. A pull request of an outside author and a draft are left out, as the ticketless sweep leaves them: they wait on their author. A READ THAT FAILED IS A STATED UNKNOWN, NOT A CLEAR:
 * a repository whose list, or a pull request whose state, could not be read keeps the signal the last sweep wrote for it.
  * @param context The pool context.
 */
export async function syncApprovalCoverage(context: PoolContext, repositoriesOf: WatchedRepositories = reviewedRepositories): Promise<void> {
  const { stateDir: stateDirectory } = context.settings;
  const last = loadSignals(stateDirectory).filter(({ kind }) => kind === "approval-not-covering-head");
  if (context.reviewer === undefined) {
    if (last.length > 0) setSignals(stateDirectory, "approval-coverage", []);
    return;
  }
  const signals: BoardSignal[] = [];
  const repositories = await repositoriesOf(context);
  for (const repository of untilStop(repositories)) signals.push(...(await repositorySignals(context, last, repository)));
  if (!isBoardStopping()) setSignals(stateDirectory, "approval-coverage", signals);
}

/**
 * The signals of `repository`'s open pull requests on the board `ctx`; `last`, the ones the last sweep wrote, are kept for it when its list could not be read.
 * @param context The pool context.
 */
async function repositorySignals(context: PoolContext, last: readonly BoardSignal[], repository: string): Promise<BoardSignal[]> {
  const urls = await context.codeHost.openPullUrlsOf(repository);
  if (urls === null) return last.filter(({ reason }) => reason.startsWith(repositoryLead(repository)));
  const signals: BoardSignal[] = [];
  for (const url of untilStop(urls)) signals.push(...signalOf(last, url, await readPull(context, url)));
  return signals;
}

/** The signal `reading` of the pull request at `url` comes to, as a list of one or none: the one in `last` for it when the reading is unknown. PURE. */
function signalOf(last: readonly BoardSignal[], url: string, reading: Reading): BoardSignal[] {
  const signal = reading === "unknown" ? last.find(({ reason }) => reason.startsWith(coverageLead(url))) : reading.signal;
  return signal === undefined || signal === null ? [] : [signal];
}

/**
 * What the pull request at `url` comes to on the board `ctx`: unknown when its review state could not be read, no signal for an outside author's or a draft, else {@link approvalCoverageSignal}.
 * @param context The pool context.
 */
async function readPull(context: PoolContext, url: string): Promise<Reading> {
  const state = await context.codeHost.readReviewState(url);
  if (state === null) return "unknown";
  if (state.trust !== "inside" || state.view.isDraft === true) return { signal: null };
  const key = `${url}@${state.head}`;
  const started = context.reviewerStarted.has(key) || context.reviewerMemory.carried.has(key);
  return { signal: approvalCoverageSignal({ url, state, started, key: heldBy(context, url)?.ticket.key ?? null }, context.now()) };
}

/**
 * The `approval-not-covering-head` signal for `pull` at `now`, or null: its newest approval by the reviewer is at another commit than its head, no review is posted at the head, no reviewer has started for it (`pull.started`), and that has stood
 * for more than {@link STUCK_MINUTES}, counted from the head's first check run to start, or from the approval's time when no check run has started (the plan's decision). PURE.
 */
export function approvalCoverageSignal(pull: Looked, now: number): BoardSignal | null {
  const { url, state } = pull;
  const approval = newestApproval(state.reviews);
  if (approval === null || isCovered(pull, approval)) return null;
  const since = firstCheckStart(state) ?? approval.at;
  if (now - since <= STUCK_MINUTES * MINUTE_MS) return null;
  const reason = `${coverageLead(url)}${approval.commit.slice(0, SHORT_HEAD)}, its head is ${state.head.slice(0, SHORT_HEAD)}, and no reviewer has started for the head`;
  return { kind: "approval-not-covering-head", key: pull.key, since, reason, act: "no board action: a reviewer starts for a head whose checks are green, or not green only while they wait for the review (approval coverage, or the board's review hold); if the head is red for another reason, fix that, and if it is not, approve the head and rerun its failed checks" };
}

/** Whether the head of `pull` needs no reviewer: `approval` covers it, a reviewer has started for it, or a review is posted at it. PURE. */
function isCovered(pull: Looked, approval: Review): boolean {
  return approval.commit === pull.state.head || pull.started || isReviewPostedAt(pull.state.reviews, pull.state.head);
}

/** The newest approval the reviewer posted on any commit of `reviews`, or null when it posted none. PURE. */
function newestApproval(reviews: readonly Review[]): Review | null {
  const approvals = reviews.filter((review) => isReviewerAuthor(review.author) && review.state === "APPROVED");
  let newest: Review | null = null;
  for (const review of approvals) if (newest === null || review.at > newest.at) newest = review;
  return newest;
}

/** When the earliest check run of `state`'s head started, in epoch milliseconds, or null when none says: CI starting on the head is the push. PURE. */
function firstCheckStart(state: ReviewState): number | null {
  const starts = rollupOf(state).map(startOf).filter(Number.isFinite);
  return starts.length === 0 ? null : Math.min(...starts);
}

/** When `check` started, in epoch milliseconds, or NaN when it says none (a run still queued reports the zero date). PURE. */
function startOf(check: RollupEntry): number {
  return typeof check?.startedAt === "string" && check.startedAt !== ZERO_DATE ? Date.parse(check.startedAt) : NaN;
}

/** The words every signal of this source about the pull request at `url` begins with, so the sweep can find the last one it wrote for it. PURE. */
function coverageLead(url: string): string {
  return `${pullLabel(url)} was approved at `;
}
