// @ts-check
/** The early pass: a head whose checks just went green gets its first reviewer within minutes. */
import { isSamePull as samePull, repositorySlugOf } from "../../board-view/pull-url.ts";
import { refreshHostClones } from "../../host-clones/host-clones.ts";
import { endReviewHolds, reconcileHolds, retryReviewHolds } from "../../merge-holds/review.ts";
import { goingOnWhileClaimsWait } from "../../outside-calls/claim-retry.ts";
import { isBoardStopping, untilStop } from "../../pool/board-stop.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { reviewedRepositoriesOf, warmOrigins } from "../../reviewer-port/reviewer-port/clone-repositories.ts";
import { isGreenHeadDue } from "../green-head-due.ts";
import { leaveIfTaken } from "../rereview-starts/look-guard.ts";
import { showStandingRefusals } from "../reviewer-look/refusal-card.ts";
import { adoptRememberedReviewers } from "../reviewer-start-attempts/memory-file.ts";
import type { UrlsTake } from "./green-head-pass.types.ts";
import { reviewPull } from "./pull-look.ts";

/**
 * THE FIRST REVIEW OF A GREEN HEAD STARTS WITHIN 2 MINUTES OF ITS CHECKS GOING GREEN (A11-306). `reviewNewHeads` looks at everything about a pull request's reviewer, and its counts (the refusals that ask a person, A11-241, and the re-posts of a verdict, A11-83) are
 * counted per look, so it stays on the feedback cadence; this pass is on a minute and does one thing: it reads each open pull request's state, and looks at the ones whose head is green, has no review and has no reviewer started and no start refused, with the same
 * `reviewPull` and so the same start. A start it makes counts no refusal (`early`), and a head it left is looked at by `reviewNewHeads` as before, so the idle gap of a green head waiting for a sweep is at most this pass's cadence and nothing else changes.
 * A head owed a re-review that found no room is looked at too (HEY-143). Each pull request read is then held from the merge queue, or let back, as its review says (HEY-371).
 * @param context the pool
 */
export async function startGreenReviewers(context: PoolContext): Promise<void> {
  await refreshHostClones(context);
  const { reviewer } = context;
  if (reviewer === undefined) return endReviewHolds(context);
  adoptRememberedReviewers(context);
  await goingOnWhileClaimsWait(context, (take) => reviewGreenRepositories(context, take));
  showStandingRefusals(context);
  if (!isBoardStopping()) await retryReviewHolds(context);
}

async function reviewGreenRepositories(context: PoolContext, take: UrlsTake["take"]): Promise<void> {
  const { codeHost, settings } = context;
  const repositories = reviewedRepositoriesOf(settings.clones, await warmOrigins(settings.clones, context.deps.originRun));
  for (const repository of untilStop(repositories)) {
    const urls = (await codeHost.openPullUrlsOf(repository)) ?? [];
    for (const url of untilStop(urls)) await take(url, () => reviewGreenHead(context, url));
  }
}

async function reviewGreenHead(context: PoolContext, url: string): Promise<void> {
  const { codeHost, reviewer } = context;
  if (reviewer === undefined) return;
  const state = await codeHost.readReviewState(url);
  if (state === null) return;
  if (await isGreenHeadDue(context, url, state)) {
    leaveIfTaken(context, url, url);
    await reviewPull({ ctx: context, reviewer, url, given: { state, early: true } });
  }
  await reconcileHolds(context, url, state);
}

/**
 * {@link startGreenReviewers} for the pull requests at `urls` alone, because a delivery named them (HEY-287): the same open lists, asked of their repositories only, and the same look. One that is not open in a reviewed repository is left.
 * @param context the pool
 * @param urls the pull requests the delivery named
 */
export async function startGreenReviewersOf(context: PoolContext, urls: readonly string[]): Promise<void> {
  const { reviewer, settings } = context;
  if (reviewer === undefined) return;
  adoptRememberedReviewers(context);
  await goingOnWhileClaimsWait(context, async (take) => {
    const repositories = reviewedRepositoriesOf(settings.clones, await warmOrigins(settings.clones, context.deps.originRun));
    for (const repository of untilStop(repositories)) await reviewNamedIn(context, repository, { urls, take });
  });
}

/**
 * Looks at the green heads of the pull requests of `repository` that are open and among `urls`.
 * @param context the pool
 * @param repository `owner/name`
 * @param delivery what this look is made for
 * @param delivery.urls the pull requests the delivery named
 * @param delivery.take the sweep's way of taking a look
 */
async function reviewNamedIn(context: PoolContext, repository: string, { urls, take }: Readonly<UrlsTake>): Promise<void> {
  const named = urls.filter((url) => repositorySlugOf(url)?.toLowerCase() === repository.toLowerCase());
  if (named.length === 0) return;
  const open = (await context.codeHost.openPullUrlsOf(repository)) ?? [];
  const namedOpen = open.filter((listed) => named.some((asked) => samePull(asked, listed)));
  for (const url of untilStop(namedOpen)) await take(url, () => reviewGreenHead(context, url));
}
