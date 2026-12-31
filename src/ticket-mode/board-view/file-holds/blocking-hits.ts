/** Which of the runs a queued run overlaps it waits for, and which it can stack on. PURE. */

import { stackBaseOf } from "../pull-status-and-notes/blocker-stacking.ts";
import type { ViewBlocker, ViewEntry } from "../view-types-and-filters.ts";
import { pullsOf } from "../view-types-and-filters.ts";
import { repositoryOf } from "../waits-on.ts";
import type { OverlapHit } from "./overlap-hold.types.ts";
import { isLive } from "./overlap-hold/claims.ts";

/**
 * The runs a queued run waits for among `hits`, the runs its claim overlaps (A11-374), or none when it starts. OVERLAP MEANS STACK, NOT WAIT: a run waits for none while it can stack on one of them. It still waits for a run that is at work with no branch to build on
 * yet, since it would otherwise run beside it off the same base, and that conflicts as the runs it stacks on do: it is stacked on that run in a later pass, once the run has pushed. With nothing to stack on, it waits for all of them, as it did. PURE.
 * @param entry the queued run
 * @param hits the runs the claim overlaps
 */
export function blockingHits(entry: ViewEntry, hits: readonly OverlapHit[]): OverlapHit[] {
  const repository = repositoryOf(entry);
  const lacking = hits.filter(({ holder }) => !isStackableOn(entry, holder, repository));
  return lacking.length < hits.length ? lacking.filter(({ holder }) => isLive(holder)) : lacking;
}

/** Whether the queued run could stack on `holder`: it has a branch with an open pull request in the run's repository, or one read as pushed there (the one rule of what is stackable, {@link stackBaseOf}). PURE.
 * @param entry the queued run
 * @param holder the run it might stack on
 * @param repository the repository of the queued run, or null when none is known
 */
const isStackableOn = (entry: ViewEntry, holder: ViewEntry, repository: string | null): boolean => repository !== null && stackBaseOf(entry, holderAsBlocker(holder, repository)) !== null;

/**
 * The run `holder` as a blocker the queued run could stack on: its ticket's branch, the commit that branch is at in the run's repository once the board read it pushed there (`pushed`), and each pull request it has by its state. The one rule of
 * what is stackable stays {@link stackBaseOf}'s: a branch with an open pull request in the run's repository, or a pushed head. PURE.
 * @param holder the run as a blocker, its branch and the commit it is at
 * @param repository the repository the blocker is read in
 */
export function holderAsBlocker(holder: ViewEntry, repository: string): ViewBlocker {
  const pushed = holder.pushed?.repo === repository ? holder.pushed.head : undefined;
  return {
    key: holder.ticket.key, state: holder.trackerState ?? "started", status: "", ...(holder.ticket.branch !== undefined && { branch: holder.ticket.branch }), ...(pushed !== undefined && { head: pushed }),
    pulls: Object.fromEntries(pullsOf(holder).map(({ url }) => [url, holder.pullStates?.[url] ?? "open"])),
  };
}
