/**
 * The text each DORA metric prints: counts, durations, and the caveats that say a rate is a count of events and not a trend.
 */
import type { FailureBlock, FrequencyBlock, LeadTimeBlock, PromotionBlock, QualifiedBlock, RestoreBlock } from "./index.types.ts";
import { LOOKBACK_DAYS, MIN_RELEASES_FOR_A_RATE, MINUTES_PER_DAY, MINUTES_PER_HOUR } from "./reading-rules.ts";

/** @param frequency @returns {string} */
export function frequencyText(frequency: FrequencyBlock): string {
  const days = Object.entries(frequency.perDay).filter(([, n]) => n > 0).map(([date, n]) => `${date.slice(5)} x${n}`);
  const missed = frequency.missedDays === null ? "; days a releasable change merged with no release: unknown (merged pull requests unreadable)"
    : (frequency.missedDays.length === 0 ? "" : `; MISSED (a releasable change merged, nothing shipped): ${frequency.missedDays.map((d) => d.slice(5)).join(", ")}`);
  return `${frequency.value} release${frequency.value === 1 ? "" : "s"} in ${LOOKBACK_DAYS} days${days.length === 0 ? "" : ` (${days.join(", ")})`}${missed}`;
}

/** @param lead @returns {string} */
export function leadText(lead: LeadTimeBlock): string {
  const unreleased = lead.unreleased === 0 ? "" : `, ${lead.unreleased} UNRELEASED (oldest ${duration(lead.oldestUnreleasedMinutes)})`;
  return `median ${duration(lead.medianMinutes)}, max ${duration(lead.maxMinutes)} over ${lead.changes} change${lead.changes === 1 ? "" : "s"}${unreleased}`;
}

/** @param minutes @returns {string} `1d02h`, `3h10m`, `45m` */
export function duration(minutes: number | null): string {
  const whole = Math.round(minutes ?? 0);
  if (whole < MINUTES_PER_HOUR) return `${whole}m`;
  if (whole < MINUTES_PER_DAY) return `${Math.floor(whole / MINUTES_PER_HOUR)}h${String(whole % MINUTES_PER_HOUR).padStart(2, "0")}m`;
  return `${Math.floor(whole / MINUTES_PER_DAY)}d${String(Math.floor((whole % MINUTES_PER_DAY) / MINUTES_PER_HOUR)).padStart(2, "0")}h`;
}

/** @param promotion @returns {string} */
export function promotionText(promotion: PromotionBlock): string {
  const unpromoted = promotion.unpromoted === 0 ? "" : `, ${promotion.unpromoted} UNPROMOTED (counted at current age; oldest ${duration(promotion.oldestUnpromotedMinutes)})`;
  const superseded = promotion.superseded === 0 ? "" : `, ${promotion.superseded} superseded (overtaken by \`latest\`: not a wait, out of the median and max)`;
  return `median ${duration(promotion.medianMinutes)}, max ${duration(promotion.maxMinutes)} over ${promotion.versions} version${promotion.versions === 1 ? "" : "s"}${unpromoted}${superseded}`;
}

/** @param qualified @returns {string} */
export function qualifiedText(qualified: QualifiedBlock): string {
  const caveat = qualified.fewVersions ? `; ONLY ${qualified.published} version${qualified.published === 1 ? "" : "s"}, fewer than ${MIN_RELEASES_FOR_A_RATE}: a count of events, not a trend` : "";
  return `${qualified.value}% (${qualified.qualified} of ${qualified.published} versions have been \`latest\`)${caveat}`;
}

/** @param failure @returns {string} */
export function failureText(failure: FailureBlock): string {
  const caveat = failure.fewReleases ? `; ONLY ${failure.releases} release${failure.releases === 1 ? "" : "s"}, fewer than ${MIN_RELEASES_FOR_A_RATE}: a count of events, not a trend` : "";
  return `${failure.value}% (${failure.failed} of ${failure.releases} releases)${caveat}`;
}

/** @param restore @returns {string} */
export function restoreText(restore: RestoreBlock): string {
  const open = restore.unrestored === 0 ? "" : `, ${restore.unrestored} UNRESTORED (counted at current age)`;
  const loose = restore.unattributed === 0 ? "" : `; ${restore.unattributed} closed with no pull request behind it, not measured`;
  return `median ${duration(restore.value)}, max ${duration(restore.maxMinutes)} over ${restore.rows} row${restore.rows === 1 ? "" : "s"}${open}${loose}`;
}
