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
import type { PullFeedback } from "../plugins/contracts/code-host.ts";
import { pullLabel } from "./board-view/pull-label.ts";
import { pullsOf } from "./board-view/view-types-and-filters.ts";
import type { PoolContext } from "./pool-context.ts";
import { HandReviewRefusal, reviewByHand } from "./pool-review-by-hand.ts";
import { log, messageOf } from "./pool-state.ts";
import type { Entry } from "./queue/queue-entries-and-outcomes.ts";

/** A pull request a run waits on to merge, as it stands at the head the review is owed for. */
type OwedReview = Readonly<{ url: string; head: string }>;

/** What the board said of each pull request head, by pool: a refusal or an answer is said once for each `url@head`, so a read every minute does not fill the log. */
const SAID = new WeakMap<PoolContext, Set<string>>();

/**
 * Ask the pool to start the reviewer of each pull request `entry` waits on to merge that is owed one (HEY-155), through {@link reviewByHand}. A refusal (a board with no reviewer, a head whose required checks have not settled green) and any other
 * error is said in the log once for each head, and does not stop the wait watch: the next read asks again.
 *
 * @param ctx the pool
 * @param entry the run, read after its pull requests were
 * @param reads what the host said of each pull request the run watches, by address
 */
export async function startOwedReviews(ctx: PoolContext, entry: Entry, reads: ReadonlyMap<string, PullFeedback>): Promise<void> {
  for (const owed of owedReviews(entry, reads, ctx.reviewerStarted)) await startOwedReview(ctx, entry, owed);
}

/**
 * The pull requests of `entry` that are owed a review now: ones the run's `working` note waits on `until: "merged"` and that are its own (opened by it, or listed by its outcome), read open at a head with no failing or unsettled required
 * check, no verdict, and no reviewer started (`started` holds `url@head` for each). A wait `until: "reviewed"` ends on the review itself, and a pull request the run did not open is left to the sweeps. PURE.
 *
 * @param entry the run
 * @param reads what the host said of each pull request the run watches, by address
 * @param started the `url@head` of each head the pool started a reviewer for
 */
export function owedReviews(entry: Entry, reads: ReadonlyMap<string, PullFeedback>, started: ReadonlySet<string>): readonly OwedReview[] {
  const own = new Set(pullsOf(entry).map(({ url }) => url));
  const waited = (entry.working?.waits ?? []).flatMap((wait) => (wait.kind === "pullRequest" && wait.until === "merged" && own.has(wait.url) ? [wait.url] : []));
  return [...new Set(waited)].flatMap((url) => {
    const read = reads.get(url);
    const head = read?.head ?? null;
    const clear = read?.state === "open" && head !== null && read.failing.length === 0 && (read.pendingRequired ?? []).length === 0 && !read.verdictAtHead;
    return clear && !started.has(`${url}@${head}`) ? [{ url, head }] : [];
  });
}

async function startOwedReview(ctx: PoolContext, entry: Entry, { url, head }: OwedReview): Promise<void> {
  const who = entry.ticket.key;
  try {
    const { said } = await reviewByHand(ctx, url, { restart: false });
    sayOnce(ctx, `${url}@${head}:asked:${said}`, `${who}: asked for the review of ${pullLabel(url)}, which it waits on to merge: ${said}`);
  } catch (err) {
    const why = err instanceof HandReviewRefusal ? err.message : messageOf(err).split("\n")[0];
    sayOnce(ctx, `${url}@${head}:refused:${why}`, `${who}: the review of ${pullLabel(url)} it waits on was not started: ${why}`);
  }
}

/**
 * Say `line` in the log unless the pool said it for `key` before.
 *
 * @param ctx the pool, whose log it is
 * @param key what the line is about, `url@head` and what happened
 * @param line what the log says
 */
function sayOnce(ctx: PoolContext, key: string, line: string): void {
  const said = SAID.get(ctx) ?? new Set<string>();
  SAID.set(ctx, said);
  if (said.has(key)) return;
  said.add(key);
  log(line);
}
