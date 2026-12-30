/** The choices and words of the Pick and Queue controls: a batch's model and effort, the Queue and Workers labels, and the unplanned count. */
import type { ViewTicket } from "../view-types-and-filters.types.ts";
import { hasPlan } from "../view-types-and-filters/pick-filters.ts";
import type { Choice } from "./pick-and-queue-labels.types.ts";


/**
 * The model and effort the tickets queued next run with: the default, with the parts chosen for this batch in its place.
 * @param defaults the model and effort a batch runs on when it chooses nothing
 * @param batch the parts this batch chooses
 */
export const batchChoice = (defaults: Choice, batch: Partial<Choice>): Choice => ({ ...defaults, ...batch });

/**
 * The parts of `chosen` that differ from the default, which is all a batch keeps. A part chosen equal to the default is dropped, so the batch
 * follows the default there when the default changes.
 * @param defaults the model and effort a batch runs on when it chooses nothing
 * @param chosen the model and effort chosen for the batch
 */
export const batchOverride = (defaults: Choice, chosen: Choice): Partial<Choice> => ({
  ...(chosen.model !== defaults.model && { model: chosen.model }),
  ...(chosen.effort !== defaults.effort && { effort: chosen.effort }),
});

/**
 * Whether a batch runs on the default, having chosen nothing of its own.
 * @param batch the parts the batch chooses
 */
export const isDefaultBatch = (batch: Partial<Choice>): boolean => Object.keys(batch).length === 0;

/**
 * What the Pick footer says beside the batch's model and effort.
 * @param defaults the model and effort a batch runs on when it chooses nothing
 * @param batch the parts the batch chooses
 */
export const batchNote = (defaults: Choice, batch: Partial<Choice>): string =>
  isDefaultBatch(batch) ? "The default" : `These tickets only. The default is ${defaults.model} at ${defaults.effort} effort`;

/**
 * What the Board says about how many workers run at once.
 * @param max the most workers that run at once
 */
export const workersLabel = (max: number): string => `Up to ${max} worker${max === 1 ? "" : "s"} at once`;

/** The Queue button's words for `count` selected tickets, `planning` of which are planned first. */
export function queueLabel(count: number, planning = 0): string {
  if (count === 0) return "Select tickets to queue";
  const queue = `Queue ${count} ticket${count === 1 ? "" : "s"}`;
  if (planning === 0) return queue;
  const which = planning < count ? String(planning) : (count === 1 ? "it" : "all");
  return `${queue}, planning ${which} first`;
}

/**
 * How many of `tickets` have no plan of their own, so would be planned first.
 * @param tickets the tickets to count
 * @param plan the pattern a plan's file name matches
 */
export const unplannedCount = (tickets: readonly ViewTicket[], plan: RegExp): number => tickets.filter((t) => !hasPlan(t, plan)).length;
