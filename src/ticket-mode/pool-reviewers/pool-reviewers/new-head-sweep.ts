// @ts-check
/** The server's sweep: every open pull request of the org's repositories gets its reviewer on each new head. */
import { goingOnWhileClaimsWait } from "../../outside-calls/claim-retry.ts";
import { isBoardStopping, untilStop } from "../../pool/board-stop.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { log } from "../../pool/pool-state.ts";
import { readAnswered, readMissed } from "../../repeated-reads/board-reads.ts";
import type { ReviewerPort } from "../../reviewer-port/reviewer-port.ts";
import { reviewedRepositoriesOf, warmOrigins } from "../../reviewer-port/reviewer-port/clone-repositories.ts";
import type { OpenPullsNote } from "../pool-reviewers.types.ts";
import { forgetMendedClaimProblems, forgetUnlistedReads } from "../pool-reviewers-forget.ts";
import { leaveIfTaken } from "../rereview-starts/look-guard.ts";
import { adoptRememberedReviewers } from "../reviewer-start-attempts/memory-file.ts";
import type { OpenUrlsReview, RepositoryReview } from "./new-head-sweep.types.ts";
import { listWhileOff } from "./off-listing.ts";
import { noteReviewerLook, reviewPull } from "./pull-look.ts";

/**
 * Every open pull request of the repositories the org holds gets its reviewer on each new head, whatever run it has (A11-119): a head whose checks have
 * settled green is started once, a head with a posted verdict is not, and a new head after requested changes is. It runs on the server's sweep, not on
 * `watchFeedback`, which reads only the pull requests of a watched run: one still running, one that ended `needs-human`, and one a person opened with no run
 * are all reviewed here. It queues no worker round, since a round is for a watched run. Runs only where there is a reviewer; what `ticket:review` started
 * is adopted first, so the two never start a second reviewer for one head. What a pull request showed is forgotten once it is no longer listed, unless a repository could not be listed: then it stays until the next sweep reads it.
 * @param context the pool
 */
export async function reviewNewHeads(context: PoolContext): Promise<void> {
  if (context.reviewer === undefined) return listWhileOff(context);
  adoptRememberedReviewers(context);
  const listed = new Set<string>();
  const unlisted = await reviewEachRepository(context, listed);
  if (!unlisted && !isBoardStopping()) forgetUnlistedReads(context, listed);
  forgetMendedClaimProblems(context);
}

async function reviewEachRepository(context: PoolContext, listed: Set<string>): Promise<boolean> {
  const { settings } = context;
  let isUnlisted = false;
  await goingOnWhileClaimsWait(context, async (take) => {
    const repositories = reviewedRepositoriesOf(settings.clones, await warmOrigins(settings.clones, context.deps.originRun));
    for (const repository of untilStop(repositories)) {
      if (await reviewRepository({ ctx: context, repository, listed, take })) isUnlisted = true;
    }
  });
  return isUnlisted;
}

async function reviewRepository({ ctx: context, repository, listed, take }: Readonly<RepositoryReview>): Promise<boolean> {
  const urls = await context.codeHost.openPullUrlsOf(repository);
  noteOpenPulls(context, repository, { isListed: urls !== null, notDone: "their reviewers are looked at on the next sweep" });
  if (urls === null) return true;
  await reviewOpenUrls({ ctx: context, listed, urls, take });
  return false;
}

async function reviewOpenUrls({ ctx: context, listed, urls, take }: OpenUrlsReview): Promise<void> {
  const { reviewer } = context;
  if (reviewer === undefined) return;
  for (const url of untilStop(urls)) {
    listed.add(url);
    await take(url, () => reviewOpenUrl(context, reviewer, url));
  }
}

/** Tells the rule of repeated reads of `context` whether the open pull requests of `repository` were listed (`isListed`); `notDone` is what follows when they were not. */
export function noteOpenPulls(context: PoolContext, repository: string, { isListed, notDone }: OpenPullsNote): void {
  const key = `open-pulls ${repository}`;
  if (isListed) return readAnswered(context, key);
  readMissed(context, { key, service: "github", words: `${repository}: its open pull requests could not be listed, so ${notDone}`, undone: "open pull requests are not listed for their reviewers" });
}

/**
 * One open pull request, looked at by a sweep: its unposted verdict is said when it changes, since a verdict that stays unposted is one line, not one per sweep.
 * @param context the pool
 * @param reviewer the reviewer port
 * @param url the pull request's address
 */
async function reviewOpenUrl(context: PoolContext, reviewer: ReviewerPort, url: string): Promise<void> {
  const before = context.pullReads.get(url)?.unposted ?? null;
  leaveIfTaken(context, url, url);
  const pulled = await reviewPull({ ctx: context, reviewer, url });
  noteReviewerLook(context, url, { isChecked: pulled !== null, nextLook: "sweep" });
  if (pulled === null) return;
  if (pulled.unposted !== null && pulled.unposted !== before) log(`${url}: ${pulled.unposted}`);
}
