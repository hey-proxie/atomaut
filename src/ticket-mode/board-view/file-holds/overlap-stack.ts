// @ts-check
/**
 * Like the rest of `board-view/`, this file is sent to the browser as one script with its relative imports dropped.
 */
import { stackBaseOf } from "../pull-status-and-notes/blocker-stacking.ts";
import { type ViewEntry } from "../view-types-and-filters.ts";
import { repositoryOf } from "../waits-on.ts";
import { blockingHits, holderAsBlocker } from "./blocking-hits.ts";
import { overlapHits } from "./overlap-hold.ts";
import type { OverlapHit } from "./overlap-hold.types.ts";
import type { OverlapStack, OverlapStackRecord } from "./overlap-stack.types.ts";

/**
 * When a run last moved: the latest of when it finished, started and was queued, all fields the queue already holds, so no read gates a start. A round queues and restarts a run, so these move with its activity. PURE.
 * @param entry the run whose last move is wanted
 */
const updatedAt = (entry: ViewEntry): number => Math.max(entry.finishedAt ?? 0, entry.startedAt ?? 0, entry.queuedAt ?? 0);

/**
 * What a queued run stacks on, or null when it stacks on nothing (A11-374). The runs its claim overlaps ({@link overlapHits}) in its own repository that it can stack on are the candidates, and it stacks on the one most recently updated
 * ({@link updatedAt}), the later in the queue on a tie; the others it could have stacked on are told to the run. A run with no repository known stacks on nothing, and neither does one that waits for a run to push ({@link blockingHits}). `hits` are the runs it overlaps,
 * when the caller has them already. PURE.
 * It starts at once on the run's branch, and the restack moves the stack onto `main` as each pull request below it merges.
 * It counts as a blocker, so its CI, notes, restack, stack merge and start priority are a blocker's.
 * @param entry the queued run
 * @param entries every run on the board, in queue order
 * @param hits the runs the claim overlaps, when the caller has them already
 */
export function overlapStackOf(entry: ViewEntry, entries: readonly ViewEntry[], hits: readonly OverlapHit[] = overlapHits(entry, entries)): OverlapStack | null {
  const repository = repositoryOf(entry);
  if (repository === null || blockingHits(entry, hits).length > 0) return null;
  const candidates = hits.flatMap(({ holder, wait }) => {
    const base = stackBaseOf(entry, holderAsBlocker(holder, repository));
    return base === null ? [] : { base, at: updatedAt(holder), place: entries.indexOf(holder), shared: wait.path };
  });
  if (candidates.length === 0) return null;
  const [chosen, ...rest] = candidates.toSorted((a, b) => b.at - a.at || b.place - a.place);
  return { base: chosen.base, others: rest.map(({ base }) => base), shared: chosen.shared };
}

/**
 * The record of what a run stacks on, as the queue keeps it. PURE.
 * @param stack what the queued run starts stacked on
 * @param stack.base the run it stacks on
 * @param stack.others the other runs it overlaps that it could have stacked on
 * @param stack.shared the first file the two share, or null where the run claimed its whole repository
 */
export const overlapRecordOf = ({ base, others, shared }: OverlapStack): OverlapStackRecord => ({
  key: base.key, repo: base.repo, branch: base.branch, head: base.head, url: base.url, shared, others: others.map(({ key, branch }) => ({ key, branch })),
});
