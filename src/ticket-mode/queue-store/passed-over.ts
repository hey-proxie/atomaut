// @ts-check
/** module: whether a walk of the start order passes a run over: it does not fit the host (HEY-143), or room is kept for a round on an open pull request that did not (HEY-450). */
import { isOpenPullRound, isRunHeldForRounds } from "../board-view/pull-reviews/open-pull-rounds.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { runOf } from "../queue/queue-transitions.ts";
import type { FitCheck, Offer } from "./queue.types.ts";

/**
 * Whether the host or the room kept for a round passes the run of `entry` over in `offer`. A run that already has its slot there is not asked again. A run held for a round is not asked whether it fits, since `fits` claims the host for what
 * it admits; a round on an open pull request that does not fit keeps room from here on.
 */
export function isPassedOver(offer: Offer, entry: Entry): boolean {
  if (offer.runs.has(runOf(entry))) return false;
  if (offer.roomFor.size > 0 && isRunHeldForRounds([...offer.ready].filter((each) => runOf(each) === runOf(entry)))) return true;
  const isUnfit = isHeldAsUnfit(entry, offer.unfit, offer.fits);
  if (isUnfit && isOpenPullRound(entry)) offer.roomFor.add(runOf(entry));
  return isUnfit;
}

/**
 * Whether the run of `entry` does not fit the host. A batch is one run: once `fits` refuses a member, the run is kept in `unfit` and none of it starts.
 * @param entry the entry whose run is asked about
 * @param unfit the runs already known not to fit, by run key
 * @param isFit whether a run fits the host
 */
function isHeldAsUnfit(entry: Entry, unfit: Set<string>, isFit: FitCheck): boolean {
  if (!unfit.has(runOf(entry)) && isFit(entry)) return false;
  unfit.add(runOf(entry));
  return true;
}
