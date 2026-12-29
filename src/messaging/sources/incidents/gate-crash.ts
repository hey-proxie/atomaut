/** The incident of a work gate that fails or has stopped completing ticks. */
import { instant, span } from "../stall.ts";
import type { CrashReason, GateUnitReading, SilentTicksQuery } from "./gate-crash.types.ts";
import type { DEFAULT_INCIDENT_CONFIG } from "./thresholds.ts";

/**
 * The gate crashing: the unit reads failed, or no tick has COMPLETED for N intervals. The second is the dead-man's switch, and it reads the completion
 * record and not the unit's own timestamp, which a crashed tick moves exactly as a good one (#3040). Either alone is enough, and the event's start is the
 * earlier of the two. The text says which kind of silence it is: ticks still starting and not finishing (a crash), or no tick starting at all.
 * @param unit the work-tick unit's reading
 * @param now the current time in ms
 * @param config the incident config, for the tick interval and the stale limit
 */
export function gateCrashEvents(unit: GateUnitReading, now: number, config: typeof DEFAULT_INCIDENT_CONFIG): Record<string, unknown>[] {
  if (unit === null || typeof unit !== "object" || typeof unit.failed !== "boolean") throw new TypeError("the unit reading needs a boolean `failed`");
  const reasons = crashReasonsOf(unit, now, config);
  const base = { key: "incident:gate-crash", kind: "incident", severity: "critical", links: [] };
  if (reasons.length === 0) return [{ ...base, firstSeenAt: now, text: "The gate is ticking again.", resolved: true }];
  return [{ ...base, firstSeenAt: Math.min(...reasons.map((reason) => reason.at)), resolved: false,
    text: `The gate is down: ${reasons.map((reason) => reason.why).join(" and ")}.` }];
}

function crashReasonsOf(unit: GateUnitReading, now: number, config: typeof DEFAULT_INCIDENT_CONFIG): CrashReason[] {
  const lastRecordAt = instant(unit.lastRecordAt, "lastRecordAt");
  const lastRunAt = instant(unit.lastRunAt, "lastRunAt");
  const staleAfter = config.gateStaleTicks * config.tickIntervalMs;
  const reasons: CrashReason[] = [];
  if (unit.failed) reasons.push({ at: instant(unit.failedAt, "failedAt"), why: "the work-tick unit has failed" });
  if (now - lastRecordAt > staleAfter) reasons.push(silentTicksReason({ lastRecordAt, lastRunAt, now, staleAfter }));
  return reasons;
}

function silentTicksReason({ lastRecordAt, lastRunAt, now, staleAfter }: SilentTicksQuery): CrashReason {
  const completed = `the last tick that COMPLETED was at ${new Date(lastRecordAt).toISOString()} (${span(now - lastRecordAt)} ago)`;
  const since = now - lastRunAt <= staleAfter
    ? `ticks are still starting (the unit last ran ${span(now - lastRunAt)} ago) and not finishing, so they are crashing`
    : `the unit has not run since either (it last ran ${span(now - lastRunAt)} ago), so the timer is not firing`;
  return { at: lastRecordAt + staleAfter, why: `${completed}, and ${since}` };
}
