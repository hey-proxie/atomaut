// @ts-check
/** `tickets.githubLineMinutes` and `tickets.openPullLimits` (HEY-690), as the board's start reads them and each later reading does. A leaf: ticket mode's settings load it. */
import { TicketSettingsRefusalError } from "../settings/settings-refusal.ts";
import { isObject, nonNegativeInteger } from "../settings/value-readers.ts";
import type { LineKeys, LineSettings } from "./line.types.ts";

export const DEFAULT_LINE_MINUTES = 15;

const REPOSITORY = /^[\w.-]+\/[\w.-]+$/;

/** The two settings of the `tickets` block, refused by name. */
export function lineLimitsOf(tickets: Readonly<Record<string, unknown>>): LineKeys {
  const githubLineMinutes = nonNegativeInteger(tickets.githubLineMinutes, "tickets.githubLineMinutes", DEFAULT_LINE_MINUTES);
  const limits = tickets.openPullLimits;
  return limits === undefined ? { githubLineMinutes } : { githubLineMinutes, openPullLimits: openPullLimitsOf(limits) };
}

/** `limits`, the value of `tickets.openPullLimits`, with its repositories lower-cased. THROWS for anything but an object of `owner/name` to a whole number of 1 or more. */
function openPullLimitsOf(limits: unknown): Readonly<Record<string, number>> {
  if (!isObject(limits) || !Object.entries(limits).every(isLimit)) {
    throw new TicketSettingsRefusalError("tickets.openPullLimits", `must be an object of owner/name to a whole number of 1 or more, not ${JSON.stringify(limits)}`);
  }
  return Object.fromEntries(Object.entries(limits as Record<string, number>).map(([repository, limit]) => [repository.toLowerCase(), limit]));
}

const isLimit = ([repository, limit]: [string, unknown]): boolean => REPOSITORY.test(repository) && Number.isSafeInteger(limit) && (limit as number) >= 1;

/** The settings that `githubLineMinutes` and `openPullLimits` name, each at its default where absent. PURE. */
export const lineSettingsOf = ({ githubLineMinutes = DEFAULT_LINE_MINUTES, openPullLimits = {} }: LineKeys): LineSettings => ({ minutes: githubLineMinutes, limits: openPullLimits });
