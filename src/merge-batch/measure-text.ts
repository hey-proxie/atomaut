/** The baseline as the command prints it (HEY-643). PURE. */
import { compareCodeUnits } from "../lib/code-unit-order.ts";
import type { Baseline, QueueCost, QueueDelay, Spread } from "./measure.types.ts";
import type { SayFigure } from "./measure-text.types.ts";

const MINUTE_MS = 60_000;

/** The lines that say `baselines`. PURE. */
export const textOf = (baselines: readonly Baseline[]): string[] => baselines.flatMap(({ repository, delay, cost }) => [repository, ...delayLines(delay), ...costLines(cost), ""]);

function delayLines({ days, firstDay, lastDay, merged, unapproved, removals, toFirstLeaving, toMerged }: QueueDelay): string[] {
  const reasons = Object.entries(removals).toSorted(([one], [two]) => compareCodeUnits(one, two)).map(([reason, count]) => `${reason} ${count}`);
  return [
    `  stored days: ${days}, ${firstDay} to ${lastDay}`,
    `  merged pull requests: ${merged}, ${unapproved} with no approval (in no delay)`,
    `  removals from the queue: ${reasons.length === 0 ? "none" : reasons.join(", ")}`,
    `  last approval to first leaving the queue: ${spreadText(toFirstLeaving, minutesText)}`,
    `  last approval to merged: ${spreadText(toMerged, minutesText)}`,
  ];
}

const minutesText = (ms: number): string => `${(ms / MINUTE_MS).toFixed(1)} min`;

const spreadText = ({ samples, median, p90 }: Spread, say: SayFigure): string =>
  (median === null || p90 === null ? "no sample" : `median ${say(median)}, p90 ${say(p90)} (${samples} samples)`);

function costLines(cost: QueueCost | null): string[] {
  if (cost === null) return ["  merge group cost: not read"];
  const { sampled, unread, unfinished, since, runnerMinutes, totalMinutes, weightedMinutes } = cost;
  const left = `${unread} not read, ${unfinished} still running`;
  return [
    `  merge groups read: ${sampled}${since === null ? "" : ` since ${since}`}; ${left}`,
    `  runner minutes for each group: ${spreadText(runnerMinutes, (minutes) => `${minutes} min`)}`,
    `  runner minutes of those groups: ${totalMinutes}, ${weightedMinutes} weighted`,
  ];
}
