// @ts-check
/** What a feedback watch pass does before it answers any run: the whole board's upkeep, then every finished run's pull requests read. */
import { openPulls } from "../../board-view/view-types-and-filters.ts";
import { isPullIn, isRunIn, runsComparedWith, unstackedOf } from "../../change-hints/watch-scope.ts";
import { watchCiSpend } from "../../ci-spend/watch.ts";
import { settleApprovedVerdictRounds } from "../../decision-rounds/approved-verdict-rounds.ts";
import { settleApprovedDecisionRounds } from "../../decision-rounds/settled-by-approval.ts";
import { withoutHeldJobs } from "../../merge-holds/ask.ts";
import { watchPersonHolds } from "../../merge-holds/person.ts";
import { recordedHolds } from "../../merge-holds/store.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { syncUnreadPulls } from "../../pool/waiting/pool-unread-pulls.ts";
import { foreignRedsOf } from "../../pool-checks/pool-foreign-checks.ts";
import { readEach } from "../../pool-settle/pool-reads.ts";
import { settleQueuedRounds } from "../../pool-settle/pool-round-pulls.ts";
import { readFeedbackOf } from "../../pull-reading/read-feedback.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { readAnswered, readMissed } from "../../repeated-reads/board-reads.ts";
import { withoutUnacquired } from "../../unacquired-jobs/pull.ts";
import { clearOverStaleBlocks } from "../feedback-flags.ts";
import type { FeedbackReads, ReadsOfRun } from "../feedback-watch.types.ts";
import type { UrlRead } from "../index.types.ts";
import { finishedNow } from "../run-state.ts";

/**
 * The pass before the finished runs: {@link tendBoard} for the full watch. Then every finished run's pull requests are read before any is answered: a red check that another run's pull request fails too is not this run's (A11-179). Null when the pass ends before the answers.
 * @param context the pool's context
 * @param scope the repository the pass watches, or null for all
 */
export async function beginFeedbackWatch(context: PoolContext, scope: string | null): Promise<FeedbackReads | null> {
  if (scope === null) await tendBoard(context);
  const finished = context.store.get().entries.filter((entry) => entry.phase === "finished" && openPulls(entry).length > 0);
  const asked = scope === null ? finished : finished.filter((entry) => isRunIn(entry, scope));
  await noteFinishedPulls(context, asked, scope);
  if (asked.length === 0) return null;
  const self = await selfLoginOf(context);
  if (self === null) return null;
  const reads = await readFeedback(context, scope === null ? finished : runsComparedWith(finished, asked), self);
  const foreign = foreignRedsOf(context, reads.map(({ entry, reads: pulls }) => ({ entry, open: pulls.filter((pull): pull is UrlRead => pull.read?.state === "open") })));
  return { reads: scope === null ? reads : await unstackedOf(context, reads.filter(({ entry }) => isRunIn(entry, scope))), foreign };
}

/** What the full watch does for the whole board before it reads: the CI spend watch beside it, which never throws and is not waited for (A11-261), the stale blocks cleared, and the queued rounds settled — a queued round holds the files of the pull requests it names until one is read merged or closed (A11-298) — before the finished runs, which may return early. `context` is the pool. */
async function tendBoard(context: PoolContext): Promise<void> {
  void watchCiSpend(context);
  clearOverStaleBlocks(context);
  await endSettledRounds(context);
}

/** Ends the queued rounds nothing is left for (A11-298, HEY-325, HEY-363), before the watch reads which runs are finished, so it picks them up in the same pass. `context` is the pool. */
async function endSettledRounds(context: PoolContext): Promise<void> {
  await settleQueuedRounds(context);
  await settleApprovedDecisionRounds(context);
  await settleApprovedVerdictRounds(context);
}

/** What `context` notes of the pull requests of the `finished` runs before any is answered: the unread ones, and who holds which. A person's hold is read with no finished run too, as it outlives the run it was made on (HEY-305); a watch of the repository `scope` reads those of that repository alone. */
async function noteFinishedPulls(context: PoolContext, finished: readonly Entry[], scope: string | null): Promise<void> {
  syncUnreadPulls(context);
  await watchPersonHolds(context, finished, (url) => scope === null || isPullIn(url, scope));
}

/**
 * The GitHub account the workers use, or null when it could not be read, saying so on the log once.
 * @param context the pool's context
 */
async function selfLoginOf(context: PoolContext): Promise<string | null> {
  const self = context.ownLogin.value ?? await context.ownLogin.readOnce(context.codeHost);
  const key = "own-login feedback";
  if (self === null) readMissed(context, { key, service: "github", words: "the GitHub account the workers use could not be read, so no pull request's feedback was read", undone: "no pull request's feedback is read" });
  else readAnswered(context, key);
  return self;
}

/**
 * The feedback on every open pull request of the `finished` runs, read a few at a time (A11-356). The reads take time, and a run that stopped, was dismissed or was handed a round meanwhile is not acted on with what was read before it: it is left
 * out, and the others are returned as the queue holds them now.
 * @param context the pool
 * @param finished the finished runs to read
 * @param self the GitHub account the workers use
 */
async function readFeedback(context: PoolContext, finished: readonly Entry[], self: string): Promise<ReadsOfRun[]> {
  const pulls = finished.flatMap((entry) => openPulls(entry).map(({ url }) => ({ entry, url })));
  const answers = await readEach(pulls, async ({ url }) => {
    const read = await readFeedbackOf(context, url, self);
    return read === null ? null : await withoutUnacquired(context, url, withoutHeldJobs(recordedHolds(context.settings.stateDir)?.[url], read));
  });
  return finished.flatMap((entry) => {
    const current = finishedNow(context, entry);
    return current === undefined ? [] : { entry: current, reads: pulls.flatMap(({ entry: owner, url }, at) => (owner === entry ? { url, read: answers[at] } : [])) };
  });
}
