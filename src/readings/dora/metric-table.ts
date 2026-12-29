/** The metrics a repository's reading is shown as: which block each reads, which way is better, its target, and what state it is in. */
import type { FailureBlock, FrequencyBlock, LeadTimeBlock, PromotionBlock, QualifiedBlock, RestoreBlock } from "../../dora/index.types.ts";
import { MINUTES_PER_DAY } from "../../dora/reading-rules.ts";
import { failureText, frequencyText, leadText, promotionText, qualifiedText, restoreText } from "../../dora/reading-text.ts";
import type { DoraMetric, MetricState, RepositoryReading } from "../dora.types.ts";

/** The chairman's targets (#3911): a merge is on `next` in under 30 minutes, and a version is on `latest` in under 24 hours. */
const NEXT_TARGET_MINUTES = 30;
const LATEST_TARGET_MINUTES = MINUTES_PER_DAY;

/** @param n @returns {number | null} whole units, `null` staying `null` */
const whole = (n: number | null): number | null => (n === null ? null : Math.round(n));

/**
 * Every metric: its id, which way is better, the block of a repository's reading it comes from, and how it prints. A block that is `null` is an
 * UNKNOWN metric; one with `undefinedBecause` is an UNDEFINED one; neither is a number. Every printed line ends with its direction.
 * `targetMinutes` is the chairman's target for a duration metric (`null`: none is set), printed beside the number.
 */
export const DORA_METRICS: readonly DoraMetric[] = Object.freeze([
  { id: "deploymentFrequency", title: "Deployment frequency", label: "Deployment frequency (releases in 14 days)", better: "higher", block: "deploymentFrequency", targetMinutes: null, of: (b: FrequencyBlock) => b.value, text: frequencyText },
  { id: "leadTimeMedianMinutes", title: "Lead time for changes", label: "Lead time for changes, median (minutes)", better: "lower", block: "leadTime", targetMinutes: NEXT_TARGET_MINUTES, of: (b: LeadTimeBlock) => whole(b.medianMinutes), text: leadText },
  { id: "leadTimeMaxMinutes", title: "Lead time for changes", label: "Lead time for changes, max (minutes)", better: "lower", block: "leadTime", targetMinutes: null, of: (b: LeadTimeBlock) => whole(b.maxMinutes), text: leadText },
  { id: "promotionLeadTimeMedianMinutes", title: "Lead time, next to latest", label: "Lead time next to latest, median (minutes)", better: "lower", block: "promotionLeadTime", targetMinutes: LATEST_TARGET_MINUTES, of: (b: PromotionBlock) => whole(b.medianMinutes), text: promotionText },
  { id: "qualifiedSharePercent", title: "Versions qualified", label: "Versions qualified (% of those published in 14 days)", better: "higher", block: "qualified", targetMinutes: null, of: (b: QualifiedBlock) => b.value, text: qualifiedText },
  { id: "changeFailureRatePercent", title: "Change failure rate", label: "Change failure rate (%)", better: "lower", block: "changeFailure", targetMinutes: null, of: (b: FailureBlock) => b.value, text: failureText },
  { id: "timeToRestoreMedianMinutes", title: "Time to restore", label: "Time to restore, median (minutes)", better: "lower", block: "restore", targetMinutes: null, of: (b: RestoreBlock) => whole(b.value), text: restoreText },
]);

/**
 * `undefined` is a third state, not a failure: a metric with nothing to measure (no regression ever opened) is undefined, and is never printed as 0.
 * @param reading the repository's reading
 * @param metric the metric to read from it
 */
export function metricState(reading: RepositoryReading, metric: DoraMetric): MetricState {
  const block = reading[metric.block];
  if (block === undefined) return { state: "unknown", reason: "this reading was taken before the metric existed" };
  if (block === null) return { state: "unknown", reason: reading.reason ?? reading.reasons[metric.block] ?? "its source could not be read" };
  if (block.undefinedBecause !== null) return { state: "undefined", reason: block.undefinedBecause };
  return { state: "value", value: metric.of(block) };
}
