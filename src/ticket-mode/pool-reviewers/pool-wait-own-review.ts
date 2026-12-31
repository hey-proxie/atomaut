// @ts-check
/**
 * The review a run's own pull request is owed while the run waits for it to merge (HEY-155), asked for by the run's wait watch (`pool-wait-pulls.ts`).
 *
 * A RUN THAT WAITED ON ITS OWN PULL REQUEST TO MERGE GOT NO REVIEWER (A11-643, 2026-12-17): its worker opened a11ign/a11ign#5781, wrote `working` with `waitingOn` it `merged`, and the pull request cannot merge without an approval. The board takes
 * a run's pull requests for review from a result outcome (`RESULT_KINDS`), and a `working` note is none. The wait watch already reads these pull requests once a minute, so it asks for the review itself, as a person's `review` does
 * ({@link reviewByHand}): the pool's own start, under the sweeps' one-look-at-a-time hold, so the reviewer is told what a ready-pr's is, and a sweep and this never start two for one head.
 *
 * THE VERDICT WAKES THE RUN THROUGH WHAT IS THERE: a block is the wait watch's `changes` trouble on its next read, and an approval arms the merge that ends the wait.
 */
import { type PullFeedback } from "../../plugins/contracts/code-host.ts";
import { pullLabel } from "../board-view/pull-label.ts";
import { pullsOf } from "../board-view/view-types-and-filters.ts";
import { isReviewHeld } from "../merge-holds/on-purpose.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import { underWay } from "../pool/work-under-way.ts";
import { type Entry } from "../queue/queue-entries-and-outcomes.ts";
import { reviewByHand } from "./pool-review-by-hand.ts";
import { HandReviewRefusalError } from "./pool-review-by-hand/hand-refusal.ts";
import type { Ask, OwedReview } from "./pool-wait-own-review.types.ts";



/** The least time between two asks for the review of one head: five minutes. A start the host refuses is counted by the pool's refusal figures, so a read every minute must not ask every minute. */
const ASK_EVERY_MS = 5 * 60_000;

/** What the board said of each pull request head, by pool: a refusal or an answer is said once for each `url@head`, so a read every minute does not fill the log. */
const SAID = new WeakMap<PoolContext, Set<string>>();

/** When each head was last asked for, and whether that ask is still under way, by pool: the ask does not hold the wait watch, so a read must not start a second ask for a head whose first has not ended. */
const ASKED = new WeakMap<PoolContext, Map<string, Ask>>();

/**
 * Ask the pool to start the reviewer of each pull request `entry` waits on to merge that is owed one (HEY-155), through {@link reviewByHand}. THE CALLER DOES NOT WAIT FOR IT: a start can wait for a sweep's look and for herdr, and the watch's
 * prompt to the worker and its hour must not wait with it. A head is asked for once in {@link ASK_EVERY_MS}, and never while its last ask is under way. A refusal (a board with no reviewer, a head whose required checks have not settled green) and
 * any other error is said in the log once for each head, and does not stop the wait watch.
 *
 * @param context the pool
 * @param entry the run, read after its pull requests were
 * @param reads what the host said of each pull request the run watches, by address
 */
export function startOwedReviews(context: PoolContext, entry: Entry, reads: ReadonlyMap<string, PullFeedback>): void {
  for (const owed of owedReviews(entry, reads, context.reviewerStarted)) if (!isReviewHeld(context, owed.url)) askOnce(context, entry, owed);
}

/**
 * Start the ask for `owed` unless its head was asked for lately or its last ask is under way.
 *
 * @param context the pool
 * @param entry the run
 * @param owed the pull request and head
 */
function askOnce(context: PoolContext, entry: Entry, owed: OwedReview): void {
  const asked = ASKED.get(context) ?? new Map<string, Ask>();
  ASKED.set(context, asked);
  const key = `${owed.url}@${owed.head}`;
  const last = asked.get(key);
  if (last !== undefined && isRecentOrUnderWay(last, context.now())) return;
  const ask = { at: context.now(), underWay: true };
  asked.set(key, ask);
  void underWay(context, `${entry.ticket.key}: the ask for the review it waits on`, startOwedReview(context, entry, owed)).finally(() => { ask.underWay = false; });
}

/** Whether `ask` is still under way, or was made less than {@link ASK_EVERY_MS} before `now`. PURE. */
const isRecentOrUnderWay = (ask: Ask, now: number): boolean => ask.underWay || now - ask.at < ASK_EVERY_MS;

/**
 * The pull requests of `entry` that are owed a review now: ones the run's `working` note waits on `until: "merged"` and that are its own (opened by it, or listed by its outcome), read open at a head with no failing or unsettled required
 * check, no verdict, and no reviewer started (`started` holds `url@head` for each). A wait `until: "reviewed"` ends on the review itself, and a pull request the run did not open is left to the sweeps. PURE.
 *
 * @param entry the run
 * @param reads what the host said of each pull request the run watches, by address
 * @param started the `url@head` of each head the pool started a reviewer for
 */
function owedReviews(entry: Entry, reads: ReadonlyMap<string, PullFeedback>, started: ReadonlySet<string>): readonly OwedReview[] {
  const own = new Set(pullsOf(entry).map(({ url }) => url));
  const waited = (entry.working?.waits ?? []).flatMap((wait) => (wait.kind === "pullRequest" && wait.until === "merged" && own.has(wait.url) ? [wait.url] : []));
  const owed: OwedReview[] = [];
  const waitedPulls = new Set(waited);
  for (const url of waitedPulls) {
    const owedHead = owedHeadOf(url, reads, started);
    if (owedHead !== null) owed.push(owedHead);
  }
  return owed;
}

/**
 * The head of the pull request at `url` that is owed a review now, read from `reads`, or null when none is: its read is green and unruled, and no reviewer started at it. PURE.
 * @param url the pull request's address
 * @param reads what the host said of each pull request the run watches
 * @param started the `url@head` of each head the pool started a reviewer for
 */
function owedHeadOf(url: string, reads: ReadonlyMap<string, PullFeedback>, started: ReadonlySet<string>): OwedReview | null {
  const read = reads.get(url);
  const head = read?.head ?? null;
  const isOwed = read !== undefined && head !== null && isOpenGreenAndUnruled(read);
  return isOwed && !started.has(`${url}@${head}`) ? { url, head } : null;
}

/** Whether `read` is an open pull request with no required check failing or unconcluded and no verdict at its head. PURE. */
const isOpenGreenAndUnruled = (read: PullFeedback): boolean => read.state === "open" && read.failing.length === 0 && (read.pendingRequired ?? []).length === 0 && (read.verdictAtHead ?? "none") === "none";


async function startOwedReview(context: PoolContext, entry: Entry, { url, head }: OwedReview): Promise<void> {
  const who = entry.ticket.key;
  try {
    const { said } = await reviewByHand(context, url, { restart: false });
    sayOnce(context, `${url}@${head}:asked:${said}`, `${who}: asked for the review of ${pullLabel(url)}, which it waits on to merge: ${said}`);
  } catch (error) {
    const why = error instanceof HandReviewRefusalError ? error.message : messageOf(error).split("\n", 1)[0];
    sayOnce(context, `${url}@${head}:refused:${why}`, `${who}: the review of ${pullLabel(url)} it waits on was not started: ${why}`);
  }
}

/**
 * Say `line` in the log unless the pool said it for `key` before.
 *
 * @param context the pool, whose log it is
 * @param key what the line is about, `url@head` and what happened
 * @param line what the log says
 */
function sayOnce(context: PoolContext, key: string, line: string): void {
  const said = SAID.get(context) ?? new Set<string>();
  SAID.set(context, said);
  if (said.has(key)) return;
  said.add(key);
  log(line);
}
