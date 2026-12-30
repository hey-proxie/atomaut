/**
 * The `summary` setting: whether there is a daily summary, when, and in which timezone.
 */

import type { Place, SummaryConfig } from "../config.types.ts";
import { describe, isObject, MessagingConfigRefusal, refusalAt, refuseUnknownKeys } from "./refusal.ts";

/** The field defaults of a summary that is DECLARED. It is not what an absent `summary` key means: that is no summary at all. */
export const DEFAULT_SUMMARY = Object.freeze({ at: "08:00", timezone: "Europe/London" });

const ALLOWED_SUMMARY_KEYS = new Set(["at", "timezone"]);

const TIME_OF_DAY = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * THE SUMMARY IS OPT-IN: an absent key is `null` and constructs no summary source. The chairman does not want a daily message.
 * A PRESENT key keeps its field defaults, so `summary: {}` asks for the 08:00 London one.
 * An explicit `null` is a malformed value to refuse, not an absent one to default, so the defaults are applied only to `undefined`.
 * @param summary the `summary` value as the file holds it, or undefined when the key is absent
 * @param place the file and dotted key a refusal names
 */
export function readSummary(summary: unknown, place: Place): SummaryConfig | null {
  if (summary === undefined) return null;
  if (!isObject(summary)) throw refusalAt(place, "summary", `it must be an object, not ${describe(summary)}`);
  const holder = summary;
  refuseUnknownKeys({ holder, allowed: ALLOWED_SUMMARY_KEYS, place, where: "summary" });
  return {
    at: readSummaryTime(holder.at === undefined ? DEFAULT_SUMMARY.at : holder.at, place),
    timezone: readTimezone(holder.timezone === undefined ? DEFAULT_SUMMARY.timezone : holder.timezone, place),
  };
}

/**
 * `Intl` is the one authority on which zones exist, and it is the one the summary's own date arithmetic will use.
 * @param timezone the zone name as the file holds it
 * @param place the file and dotted key a refusal names
 */
function readTimezone(timezone: unknown, place: Place) {
  if (typeof timezone !== "string" || timezone === "") {
    throw refusalAt(place, "summary.timezone", `it must be a non-empty string, not ${describe(timezone)}`);
  }
  refuseUnknownTimezone(timezone, place);
  return timezone;
}

function refuseUnknownTimezone(timezone: string, place: Place): void {
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: timezone });
  } catch (error) {
    throw new MessagingConfigRefusal(`${place.key}.summary.timezone`, `\`${timezone}\` is not a timezone this runtime knows`, { source: place.source, options: { cause: error } });
  }
}

function readSummaryTime(at: unknown, place: Place): string {
  if (typeof at !== "string" || !TIME_OF_DAY.test(at)) {
    throw refusalAt(place, "summary.at", `${JSON.stringify(at)} is not a 24-hour HH:MM time`);
  }
  return at;
}
